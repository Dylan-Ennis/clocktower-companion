import type { Db } from '@/server/db';
import { getCharacter } from '@/lib/characters';
import { phaseRank } from '@/lib/characters/abilities/effects';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { suggestWin, type WinReason, type WinSuggestion } from '@/lib/rules/day';
import { daySeats, executionDoneOn, extraDayOn } from '@/server/day';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { lockNightGame, nightNumber, type Rings } from '@/server/night';

export type { WinReason, WinSuggestion };

/** Whether the game looks over. The ST confirms; nothing ends by itself. */
export async function winSuggestion(db: Db, gameId: string): Promise<{ win: WinSuggestion | null; mayorHint: boolean }> {
  const { rows: [game] } = await db.query<{ status: string; current_phase: string | null; script_id: string }>(
    'select status, current_phase, script_id from games where id = $1', [gameId]);
  if (!game || game.status !== 'in_progress' || !game.current_phase) return { win: null, mayorHint: false };
  const phase = game.current_phase;
  if (await extraDayOn(db, gameId, phase, game.script_id)) return { win: null, mayorHint: false };
  const isDay = phase.startsWith('D');
  const seats = await daySeats(db, gameId, nightNumber(phase));
  const { rows: deaths } = await db.query<{ player_id: string; phase: string; cause: string; created_at: Date }>(
    'select player_id, phase, cause::text as cause, created_at from deaths where game_id = $1', [gameId]);

  // How the most recent Demon died (a starpassed Imp's seat still says imp).
  const demonPlayers = new Set(seats.filter(s => getCharacter(s.characterId).team === 'demon').map(s => s.playerId));
  const newestFirst = [...deaths]
    .sort((a, b) => phaseRank(b.phase) - phaseRank(a.phase) || new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const demonDeaths = newestFirst.filter(d => demonPlayers.has(d.player_id));

  // A character whose team loses if they are executed (the Saint), executed today.
  const saint = isDay ? seats.find(s => moduleFor(s.characterId).loseIfExecuted
    && deaths.some(d => d.player_id === s.playerId && d.phase === phase && d.cause === 'execution')) : undefined;

  return suggestWin({
    seats,
    isDay,
    demonDeathCause: demonDeaths[0]?.cause ?? null,
    lastDeathCause: newestFirst[0]?.cause ?? null,
    saintExecutedToday: saint ? { impaired: saint.impaired } : null,
    executedToday: isDay ? await executionDoneOn(db, gameId, phase) : false,
  });
}

/** The ST ends the game: the result, and each seat's final state, for stats. */
export async function endGame(
  db: Db, gameId: string, input: { winningTeam: 'good' | 'evil'; winReason: WinReason; notes: string | null },
): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.status !== 'in_progress') throw new AppError('INVALID_STATE', 'The game is not running');
    const { rows: [{ final_day }] } = await tx.query<{ final_day: number }>(
      `select coalesce(max(substring(phase from 2)::int), 0)::int as final_day from phases where game_id = $1 and phase like 'D%'`, [gameId]);
    const { rows: [{ alive }] } = await tx.query<{ alive: number }>(
      'select count(*)::int as alive from seats where game_id = $1 and is_alive', [gameId]);
    await tx.query(
      `update games set status = 'ended', ended_at = now(), winning_team = $2, win_reason = $3, notes = $4,
                        final_day = $5, final_alive_count = $6, day_timer_ends_at = null
       where id = $1`,
      [gameId, input.winningTeam, input.winReason, input.notes, final_day, alive]);
    await tx.query(
      `update seats set final_character_id = current_character_id, final_alignment = current_alignment, survived = is_alive
       where game_id = $1`, [gameId]);
    await tx.query('update night_prompts set closed_at = now() where game_id = $1 and closed_at is null', [gameId]);
    await tx.query('update phases set ended_at = now() where game_id = $1 and ended_at is null', [gameId]);
    await logEvent(tx, { gameId, phase: game.current_phase, actor: 'st', type: 'game_ended', payload: input });
    const { rows } = await tx.query<{ channel_key: string }>('select channel_key from seats where game_id = $1', [gameId]);
    return { ring: [...rows.map(r => r.channel_key), game.st_channel_key, game.table_channel_key] };
  });
}
