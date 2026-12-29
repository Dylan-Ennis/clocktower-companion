import type { Db } from '@/server/db';
import { charactersForScript, getCharacter, getScript } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { distributionFor, outsiderShiftsFor, shownTeamOf, type Distribution } from '@/lib/rules/setup';
import { needsRedHerring, shownCharacterOf, validateSetup, type SetupDraft, type SetupInput } from '@/lib/rules/validateSetup';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { customRosterFor, listSeats, type SeatRow } from '@/server/games';
import type { InfoDraft } from '@/lib/rules/info';
import { writeTeamInfoAtStart } from '@/server/nightInfo';
import { isUuid } from '@/server/sql';

interface GameState {
  id: string;
  script_id: string;
  custom_role_ids: string[] | null;
  player_count: number;
  status: string;
  current_phase: string | null;
  st_channel_key: string;
  table_channel_key: string;
}

type SetupRequest = (SetupInput | { draft: SetupDraft }) & { pool?: string[] | null };

async function lockGame(tx: Db, gameId: string): Promise<GameState> {
  if (!isUuid(gameId)) throw new AppError('NOT_FOUND', 'Game not found');
  const { rows } = await tx.query<GameState>(
    `select id, script_id, custom_role_ids, player_count, status, current_phase, st_channel_key, table_channel_key
     from games where id = $1 for update`,
    [gameId],
  );
  if (!rows[0]) throw new AppError('NOT_FOUND', 'Game not found');
  return rows[0];
}

/** A script change discards the character setup while keeping the room and every seat. */
export async function changeGameScript(db: Db, gameId: string, scriptId: string, roleIds?: string[]): Promise<{ ring: string[] }> {
  const script = getScript(scriptId);
  const customRoleIds = customRosterFor(scriptId, roleIds);
  return db.transaction(async tx => {
    const game = await lockGame(tx, gameId);
    if (game.status !== 'lobby' && game.status !== 'setup') {
      throw new AppError('INVALID_STATE', 'Change the script before starting the game');
    }
    if (scriptId === game.script_id && customRoleIds?.join(',') === game.custom_role_ids?.join(',')) return { ring: [] };

    await tx.query(
      `update seats set starting_character_id = null, current_character_id = null,
         starting_alignment = null, current_alignment = null, drunk_shown_character_id = null
       where game_id = $1`, [gameId],
    );
    await tx.query('delete from game_setup where game_id = $1', [gameId]);
    await tx.query('delete from game_setup_drafts where game_id = $1', [gameId]);
    await tx.query('delete from game_characters where game_id = $1', [gameId]);
    await tx.query(
      `update games set script_id = $2, status = 'lobby', is_practice = is_practice or $3, custom_role_ids = $4,
         townsfolk_count = null, outsider_count = null, minion_count = null, demon_count = null
       where id = $1`, [gameId, scriptId, !script.playable, customRoleIds],
    );
    await logEvent(tx, {
      gameId, phase: null, actor: 'st', type: 'script_changed',
      payload: { previousScriptId: game.script_id, scriptId, ...(customRoleIds ? { customRoleIds } : {}) },
    });
    const seats = await listSeats(tx, gameId);
    return { ring: [game.st_channel_key, game.table_channel_key, ...seats.map(seat => seat.channelKey)] };
  });
}

function validateDraft(game: GameState, draft: SetupDraft): void {
  if (draft.scriptId !== game.script_id) throw new AppError('INVALID_STATE', 'The game script changed. Refresh the setup.');
  if (draft.characterIds.length !== game.player_count) throw new AppError('BAD_REQUEST', 'List a character or an empty choice for each seat');
  const allowed = new Set(charactersForScript(game.script_id, game.custom_role_ids).map(role => role.id));
  if ([...draft.characterIds, ...draft.bluffs, draft.drunkShownCharacterId, draft.lunaticShownCharacterId].some(id => id && !allowed.has(id))) {
    throw new AppError('BAD_REQUEST', 'Use characters from the current script');
  }
  const redHerring = draft.redHerringSeatNumber;
  if (redHerring !== null && (!Number.isInteger(redHerring) || redHerring < 1 || redHerring > game.player_count)) {
    throw new AppError('BAD_REQUEST', 'Choose a seat in this game as the red herring');
  }
}

async function storeDraft(tx: Db, gameId: string, draft: SetupDraft): Promise<boolean> {
  const { rows } = await tx.query(
    `insert into game_setup_drafts (game_id, draft) values ($1, $2::jsonb)
     on conflict (game_id) do update set draft = excluded.draft
     where game_setup_drafts.draft is distinct from excluded.draft returning game_id`,
    [gameId, JSON.stringify(draft)],
  );
  return rows.length > 0;
}

/** Saves an incomplete character plan for the Storyteller while the lobby fills. */
export async function saveSetupDraft(db: Db, gameId: string, draft: SetupDraft): Promise<{ ring: string[] }> {
  return db.transaction(async tx => {
    const game = await lockGame(tx, gameId);
    if (game.status !== 'lobby' && game.status !== 'setup') throw new AppError('INVALID_STATE', 'The game has already started');
    validateDraft(game, draft);
    const changed = await storeDraft(tx, gameId, draft);
    if (changed && game.status === 'setup') await tx.query(`update games set status = 'lobby' where id = $1`, [gameId]);
    return { ring: changed ? [game.st_channel_key] : [] };
  });
}

/** Whether this character's player is shown another character as their own. */
const showsAnother = (characterId: string) => shownTeamOf(characterId) !== undefined;

function setupForSeats(game: GameState, seats: SeatRow[], request: SetupRequest): SetupInput & { pool?: string[] | null } {
  if (!('draft' in request)) return request;
  const { draft, pool } = request;
  validateDraft(game, draft);
  return {
    assignments: seats.map(seat => ({ seatId: seat.id, characterId: draft.characterIds[seat.seatNumber - 1] })),
    drunkShownCharacterId: draft.characterIds.some(showsAnother) ? draft.drunkShownCharacterId : null,
    ...(draft.lunaticShownCharacterId === undefined ? {} : { lunaticShownCharacterId: draft.lunaticShownCharacterId }),
    bluffs: draft.bluffs.filter(Boolean),
    redHerringSeatId: seats.find(seat => seat.seatNumber === draft.redHerringSeatNumber)?.id ?? null,
    ...(pool ? { pool } : {}),
  };
}

/**
 * The Outsider shift this setup used: 0 when no character in play can shift the Outsiders, else the one
 * of their possible shifts that the counts match (in Trouble Brewing the Baron's 2), else null (unknown: e.g. a
 * 3–4 player game's free mix with a shifter).
 */
function outsiderShiftOf(playerCount: number, characterIds: string[], counts: Distribution): number | null {
  const shifts = outsiderShiftsFor(characterIds);
  // No character in play can shift the Outsiders: the shift is known, and it is 0.
  if (shifts.length === 1 && shifts[0] === 0) return 0;
  const base = distributionFor(playerCount);
  const shift = counts.outsider - base.outsider;
  return outsiderShiftsFor(characterIds, playerCount).includes(shift) && counts.townsfolk === base.townsfolk - shift ? shift : null;
}

/**
 * Saves the ST's character assignment and setup choices. Allowed until the game starts. `pool` is the
 * characters the ST ticked for the draw; without one, every character's `in_pool` is left unknown.
 */
export async function saveSetup(db: Db, gameId: string, request: SetupRequest): Promise<void> {
  await db.transaction(async tx => {
    const game = await lockGame(tx, gameId);
    if (game.status !== 'lobby' && game.status !== 'setup') throw new AppError('INVALID_STATE', 'The game has already started');

    const seats = await listSeats(tx, gameId);
    const input = setupForSeats(game, seats, request);
    const seatIds = new Set(seats.map(s => s.id));
    const errors = validateSetup(game.script_id, game.player_count, input, game.custom_role_ids);
    if (seats.length !== game.player_count || input.assignments.some(a => !seatIds.has(a.seatId))) {
      if (!errors.includes('Every seat needs exactly one character')) errors.unshift('Every seat needs exactly one character');
    }
    if (errors.length) throw new AppError('INVALID_SETUP', 'This setup is not valid', errors);

    const counts = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
    for (const a of input.assignments) {
      const c = getCharacter(a.characterId);
      counts[c.team as keyof typeof counts]++;
      await tx.query(
        `update seats set starting_character_id = $2, current_character_id = $2,
           starting_alignment = $3, current_alignment = $3, drunk_shown_character_id = $4
         where id = $1`,
        [a.seatId, c.id, c.defaultAlignment, shownCharacterOf(c.id, input)],
      );
    }

    // A red herring only exists when a Fortune Teller (real, or the Drunk's shown role) is in play.
    const redHerringPlayerId = needsRedHerring(input) && input.redHerringSeatId
      ? seats.find(s => s.id === input.redHerringSeatId)?.playerId ?? null : null;
    const [b1, b2, b3] = input.bluffs;
    const characterIds = input.assignments.map(a => a.characterId);
    const outsiderShift = outsiderShiftOf(game.player_count, characterIds, counts);
    // baron_in_play predates outsider_shift: whether a character that moves Outsiders (the Baron) is in play.
    const baronInPlay = characterIds.some(id => moduleFor(id).outsiderShifts?.some(s => s !== 0) ?? false);
    const shownRole = characterIds.find(id => shownTeamOf(id) === 'townsfolk') ?? characterIds.find(showsAnother);
    const shown = shownRole ? shownCharacterOf(shownRole, input) : null;
    await tx.query(
      `insert into game_setup (game_id, demon_bluff_1, demon_bluff_2, demon_bluff_3, red_herring_player_id, drunk_shown_character_id, baron_in_play, outsider_shift)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (game_id) do update set demon_bluff_1 = excluded.demon_bluff_1, demon_bluff_2 = excluded.demon_bluff_2,
         demon_bluff_3 = excluded.demon_bluff_3, red_herring_player_id = excluded.red_herring_player_id,
         drunk_shown_character_id = excluded.drunk_shown_character_id, baron_in_play = excluded.baron_in_play,
         outsider_shift = excluded.outsider_shift`,
      [gameId, b1 ?? null, b2 ?? null, b3 ?? null, redHerringPlayerId, shown, baronInPlay, outsiderShift],
    );
    // One row per character of the script: in the ticked pool or not, or unknown when no pool was used.
    const pool = input.pool ? new Set(input.pool) : null;
    for (const c of charactersForScript(game.script_id, game.custom_role_ids)) {
      await tx.query(
        `insert into game_characters (game_id, character_id, in_pool) values ($1, $2, $3)
         on conflict (game_id, character_id) do update set in_pool = excluded.in_pool`,
        [gameId, c.id, pool ? pool.has(c.id) : game.custom_role_ids ? true : null],
      );
    }
    await tx.query(
      `update games set status = 'setup', townsfolk_count = $2, outsider_count = $3, minion_count = $4, demon_count = $5 where id = $1`,
      [gameId, counts.townsfolk, counts.outsider, counts.minion, counts.demon],
    );
    if ('draft' in request) await storeDraft(tx, gameId, request.draft);
    else await tx.query('delete from game_setup_drafts where game_id = $1', [gameId]);
    await logEvent(tx, { gameId, phase: null, actor: 'st', type: 'setup_saved', payload: input });
  });
}

/**
 * Starts night 1 and releases every player's role card at the same moment.
 * The Storyteller can supply fake Demon info per seat. Otherwise the player gets the seeded suggestion.
 */
export async function startGame(db: Db, gameId: string, opts: { fakeDemonInfo?: Record<string, InfoDraft> } = {}): Promise<void> {
  await db.transaction(async tx => {
    const game = await lockGame(tx, gameId);
    if (game.status !== 'setup') throw new AppError('INVALID_STATE', 'Save a valid setup before starting');
    const { rows: seats } = await tx.query<{ player_id: string; seat_number: number; is_alive: boolean; current_character_id: string | null; drunk_shown_character_id: string | null }>(
      'select player_id, seat_number, is_alive, current_character_id, drunk_shown_character_id from seats where game_id = $1',
      [gameId],
    );
    if (seats.length !== game.player_count || seats.some(s => !s.current_character_id)) {
      throw new AppError('INVALID_STATE', 'Every seat needs a character before the game starts');
    }
    const { rows: [saved] } = await tx.query<{ draft: SetupDraft }>('select draft from game_setup_drafts where game_id = $1', [gameId]);
    if (saved && seats.some(seat => seat.current_character_id !== saved.draft.characterIds[seat.seat_number - 1])) {
      throw new AppError('INVALID_STATE', 'The seating changed. Save the character setup again before starting.');
    }
    await tx.query(`update games set status = 'in_progress', started_at = now(), current_phase = 'N1' where id = $1`, [gameId]);
    await tx.query(`insert into phases (game_id, phase, alive_count_at_start) values ($1, 'N1', $2)`, [gameId, seats.filter(s => s.is_alive).length]);
    // Marked dead by the Storyteller during setup (`saveOverride`): the death counts from the start.
    await tx.query(`insert into deaths (game_id, phase, player_id, cause) select game_id, 'N1', player_id, 'other' from seats where game_id = $1 and not is_alive`, [gameId]);
    await tx.query(`update seats set died_in_phase = 'N1', death_cause = 'other' where game_id = $1 and not is_alive`, [gameId]);
    for (const s of seats) {
      const hasShownRole = showsAnother(s.current_character_id!);
      await tx.query(
        `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_is_true, released_at)
         values ($1, 'N1', $2, 'role', $3, $4, now())`,
        [gameId, s.player_id, hasShownRole ? s.drunk_shown_character_id : s.current_character_id, hasShownRole ? 'false' : 'true'],
      );
    }
    await writeTeamInfoAtStart(tx, gameId, opts.fakeDemonInfo);
    await tx.query('delete from game_setup_drafts where game_id = $1', [gameId]);
    await logEvent(tx, { gameId, phase: 'N1', actor: 'st', type: 'game_started' });
  });
}

/** The ST shows a player their character again (like a player asking in person). */
export async function resendRole(db: Db, gameId: string, seatId: string): Promise<void> {
  await db.transaction(async tx => {
    const game = await lockGame(tx, gameId);
    if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');
    if (!isUuid(seatId)) throw new AppError('NOT_FOUND', 'Seat not found');
    const { rows } = await tx.query<{
      player_id: string; current_character_id: string; drunk_shown_character_id: string | null; traveller_info: string | null;
    }>(
      `select s.player_id, s.current_character_id, s.drunk_shown_character_id,
              (select i.info_text from info_given i
               where s.is_traveller and i.game_id = s.game_id and i.player_id = s.player_id and i.info_type = 'role'
               order by i.sent_at, i.id limit 1) as traveller_info
       from seats s where s.id = $1 and s.game_id = $2 and s.traveller_departed_at is null`,
      [seatId, gameId],
    );
    const s = rows[0];
    if (!s) throw new AppError('NOT_FOUND', 'Seat not found');
    const hasShownRole = showsAnother(s.current_character_id);
    await tx.query(
      `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_is_true, info_text, released_at)
       values ($1, $2, $3, 'role_reminder', $4, $5, $6, now())`,
      [gameId, game.current_phase, s.player_id, hasShownRole ? s.drunk_shown_character_id : s.current_character_id,
        hasShownRole ? 'false' : 'true', s.traveller_info],
    );
    await logEvent(tx, { gameId, phase: game.current_phase, actor: 'st', type: 'role_resent', payload: { seatId } });
  });
}
