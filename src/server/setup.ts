import type { Db } from '@/server/db';
import { getCharacter } from '@/lib/characters';
import { validateSetup, type SetupInput } from '@/lib/rules/validateSetup';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { listSeats } from '@/server/games';
import { writeTeamInfoAtStart } from '@/server/nightInfo';
import { isUuid } from '@/server/sql';

interface GameState {
  id: string;
  script_id: string;
  player_count: number;
  status: string;
  current_phase: string | null;
}

async function lockGame(tx: Db, gameId: string): Promise<GameState> {
  if (!isUuid(gameId)) throw new AppError('NOT_FOUND', 'Game not found');
  const { rows } = await tx.query<GameState>(
    'select id, script_id, player_count, status, current_phase from games where id = $1 for update',
    [gameId],
  );
  if (!rows[0]) throw new AppError('NOT_FOUND', 'Game not found');
  return rows[0];
}

/** Saves the ST's character assignment and setup choices. Allowed until the game starts. */
export async function saveSetup(db: Db, gameId: string, input: SetupInput): Promise<void> {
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
        [a.seatId, c.id, c.defaultAlignment, c.id === 'drunk' ? input.drunkShownCharacterId : null],
      );
    }

    // A red herring only exists when a Fortune Teller (real, or the Drunk's shown role) is in play.
    const ftInPlay = input.assignments.some(a => a.characterId === 'fortuneteller') ||
      (input.assignments.some(a => a.characterId === 'drunk') && input.drunkShownCharacterId === 'fortuneteller');
    const redHerringPlayerId = ftInPlay && input.redHerringSeatId ? seats.find(s => s.id === input.redHerringSeatId)?.playerId ?? null : null;
    const [b1, b2, b3] = input.bluffs;
    const baronInPlay = input.assignments.some(a => a.characterId === 'baron');
    const drunkShown = input.assignments.some(a => a.characterId === 'drunk') ? input.drunkShownCharacterId : null;
    await tx.query(
      `insert into game_setup (game_id, demon_bluff_1, demon_bluff_2, demon_bluff_3, red_herring_player_id, drunk_shown_character_id, baron_in_play)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (game_id) do update set demon_bluff_1 = excluded.demon_bluff_1, demon_bluff_2 = excluded.demon_bluff_2,
         demon_bluff_3 = excluded.demon_bluff_3, red_herring_player_id = excluded.red_herring_player_id,
         drunk_shown_character_id = excluded.drunk_shown_character_id, baron_in_play = excluded.baron_in_play`,
      [gameId, b1 ?? null, b2 ?? null, b3 ?? null, redHerringPlayerId, drunkShown, baronInPlay],
    );
    await tx.query(
      `update games set status = 'setup', townsfolk_count = $2, outsider_count = $3, minion_count = $4, demon_count = $5 where id = $1`,
      [gameId, counts.townsfolk, counts.outsider, counts.minion, counts.demon],
    );
    await logEvent(tx, { gameId, phase: null, actor: 'st', type: 'setup_saved', payload: input });
  });
}

/** Starts night 1 and releases every player's role card at the same moment. */
export async function startGame(db: Db, gameId: string): Promise<void> {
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
      const isDrunk = s.current_character_id === 'drunk';
      await tx.query(
        `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_is_true, released_at)
         values ($1, 'N1', $2, 'role', $3, $4, now())`,
        [gameId, s.player_id, isDrunk ? s.drunk_shown_character_id : s.current_character_id, isDrunk ? 'false' : 'true'],
      );
    }
    await writeTeamInfoAtStart(tx, gameId);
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
    const isDrunk = s.current_character_id === 'drunk';
    await tx.query(
      `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_is_true, released_at)
       values ($1, $2, $3, 'role_reminder', $4, $5, now())`,
      [gameId, game.current_phase, s.player_id, isDrunk ? s.drunk_shown_character_id : s.current_character_id, isDrunk ? 'false' : 'true'],
    );
    await logEvent(tx, { gameId, phase: game.current_phase, actor: 'st', type: 'role_resent', payload: { seatId } });
  });
}
