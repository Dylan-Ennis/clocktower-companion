import type { Db } from '@/server/db';
import { charactersForScript, getCharacter, getScript } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { distributionFor, outsiderShiftsFor, shownTeamOf, type Distribution } from '@/lib/rules/setup';
import { needsRedHerring, shownCharacterOf, validateSetup, type SetupInput } from '@/lib/rules/validateSetup';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { listSeats } from '@/server/games';
import type { InfoDraft } from '@/lib/rules/info';
import { writeTeamInfoAtStart } from '@/server/nightInfo';
import { isUuid } from '@/server/sql';

interface GameState {
  id: string;
  script_id: string;
  player_count: number;
  status: string;
  current_phase: string | null;
  st_channel_key: string;
  table_channel_key: string;
}

async function lockGame(tx: Db, gameId: string): Promise<GameState> {
  if (!isUuid(gameId)) throw new AppError('NOT_FOUND', 'Game not found');
  const { rows } = await tx.query<GameState>(
    `select id, script_id, player_count, status, current_phase, st_channel_key, table_channel_key
     from games where id = $1 for update`,
    [gameId],
  );
  if (!rows[0]) throw new AppError('NOT_FOUND', 'Game not found');
  return rows[0];
}

/** A script change discards the character setup while keeping the room and every seat. */
export async function changeGameScript(db: Db, gameId: string, scriptId: string): Promise<{ ring: string[] }> {
  const script = getScript(scriptId);
  return db.transaction(async tx => {
    const game = await lockGame(tx, gameId);
    if (game.status !== 'lobby' && game.status !== 'setup') {
      throw new AppError('INVALID_STATE', 'Change the script before starting the game');
    }
    if (scriptId === game.script_id) return { ring: [] };

    await tx.query(
      `update seats set starting_character_id = null, current_character_id = null,
         starting_alignment = null, current_alignment = null, drunk_shown_character_id = null
       where game_id = $1`, [gameId],
    );
    await tx.query('delete from game_setup where game_id = $1', [gameId]);
    await tx.query('delete from game_characters where game_id = $1', [gameId]);
    await tx.query(
      `update games set script_id = $2, status = 'lobby', is_practice = is_practice or $3,
         townsfolk_count = null, outsider_count = null, minion_count = null, demon_count = null
       where id = $1`, [gameId, scriptId, !script.playable],
    );
    await logEvent(tx, {
      gameId, phase: null, actor: 'st', type: 'script_changed', payload: { previousScriptId: game.script_id, scriptId },
    });
    const seats = await listSeats(tx, gameId);
    return { ring: [game.st_channel_key, game.table_channel_key, ...seats.map(seat => seat.channelKey)] };
  });
}

/** Whether this character's player is shown another character as their own. */
const showsAnother = (characterId: string) => shownTeamOf(characterId) !== undefined;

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
export async function saveSetup(db: Db, gameId: string, input: SetupInput & { pool?: string[] | null }): Promise<void> {
  await db.transaction(async tx => {
    const game = await lockGame(tx, gameId);
    if (game.status !== 'lobby' && game.status !== 'setup') throw new AppError('INVALID_STATE', 'The game has already started');

    const seats = await listSeats(tx, gameId);
    const seatIds = new Set(seats.map(s => s.id));
    const errors = validateSetup(game.script_id, game.player_count, input);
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
    const shown = characterIds.some(showsAnother) ? input.drunkShownCharacterId : null;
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
    for (const c of charactersForScript(game.script_id)) {
      await tx.query(
        `insert into game_characters (game_id, character_id, in_pool) values ($1, $2, $3)
         on conflict (game_id, character_id) do update set in_pool = excluded.in_pool`,
        [gameId, c.id, pool ? pool.has(c.id) : null],
      );
    }
    await tx.query(
      `update games set status = 'setup', townsfolk_count = $2, outsider_count = $3, minion_count = $4, demon_count = $5 where id = $1`,
      [gameId, counts.townsfolk, counts.outsider, counts.minion, counts.demon],
    );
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
    const { rows: seats } = await tx.query<{ player_id: string; current_character_id: string | null; drunk_shown_character_id: string | null }>(
      'select player_id, current_character_id, drunk_shown_character_id from seats where game_id = $1',
      [gameId],
    );
    if (seats.length !== game.player_count || seats.some(s => !s.current_character_id)) {
      throw new AppError('INVALID_STATE', 'Every seat needs a character before the game starts');
    }
    await tx.query(`update games set status = 'in_progress', started_at = now(), current_phase = 'N1' where id = $1`, [gameId]);
    await tx.query(`insert into phases (game_id, phase, alive_count_at_start) values ($1, 'N1', $2)`, [gameId, seats.length]);
    for (const s of seats) {
      const hasShownRole = showsAnother(s.current_character_id!);
      await tx.query(
        `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_is_true, released_at)
         values ($1, 'N1', $2, 'role', $3, $4, now())`,
        [gameId, s.player_id, hasShownRole ? s.drunk_shown_character_id : s.current_character_id, hasShownRole ? 'false' : 'true'],
      );
    }
    await writeTeamInfoAtStart(tx, gameId, opts.fakeDemonInfo);
    await logEvent(tx, { gameId, phase: 'N1', actor: 'st', type: 'game_started' });
  });
}

/** The ST shows a player their character again (like a player asking in person). */
export async function resendRole(db: Db, gameId: string, seatId: string): Promise<void> {
  await db.transaction(async tx => {
    const game = await lockGame(tx, gameId);
    if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');
    if (!isUuid(seatId)) throw new AppError('NOT_FOUND', 'Seat not found');
    const { rows } = await tx.query<{ player_id: string; current_character_id: string; drunk_shown_character_id: string | null }>(
      'select player_id, current_character_id, drunk_shown_character_id from seats where id = $1 and game_id = $2',
      [seatId, gameId],
    );
    const s = rows[0];
    if (!s) throw new AppError('NOT_FOUND', 'Seat not found');
    const hasShownRole = showsAnother(s.current_character_id);
    await tx.query(
      `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_is_true, released_at)
       values ($1, $2, $3, 'role_reminder', $4, $5, now())`,
      [gameId, game.current_phase, s.player_id, hasShownRole ? s.drunk_shown_character_id : s.current_character_id, hasShownRole ? 'false' : 'true'],
    );
    await logEvent(tx, { gameId, phase: game.current_phase, actor: 'st', type: 'role_resent', payload: { seatId } });
  });
}
