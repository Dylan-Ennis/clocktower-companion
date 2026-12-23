import type { Db } from '@/server/db';
import { getCharacter, getScript } from '@/lib/characters';
import { realDeaths } from '@/lib/characters/abilities/deaths';
import { phaseRank } from '@/lib/characters/abilities/effects';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { suggestWin, type WinReason, type WinSuggestion } from '@/lib/rules/day';
import { daySeats, executedPlayerOn, extraDayOn } from '@/server/day';
import { stepOrder } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { cancelOpenExile } from '@/server/exileRows';
import { loadSnapshot, lockNightGame, nightNumber, placeWithoutStep, usesKillBox, type Rings } from '@/server/nightLoad';

export type { WinReason, WinSuggestion };

/** Whether the game looks over. The ST confirms; nothing ends by itself. */
export async function winSuggestion(db: Db, gameId: string): Promise<{ win: WinSuggestion | null; mayorHint: boolean }> {
  const { rows: [game] } = await db.query<{ status: string; current_phase: string | null; script_id: string }>(
    'select status, current_phase, script_id from games where id = $1', [gameId]);
  if (!game || game.status !== 'in_progress' || !game.current_phase || getScript(game.script_id).storytellerRulings) {
    return { win: null, mayorHint: false };
  }
  const phase = game.current_phase;
  const extraDay = await extraDayOn(db, gameId, phase, game.script_id);
  const isDay = phase.startsWith('D');
  const seats = await daySeats(db, gameId, nightNumber(phase));
  const executedPlayer = isDay ? await executedPlayerOn(db, gameId, phase) : null;
  const { rows: deaths } = await db.query<{
    player_id: string; phase: string; cause: string; step_action_id: string | null; has_appears_dead: boolean;
    acting: string | null; source: string | null;
  }>(
    `select d.player_id, d.phase, d.cause::text as cause, d.step_action_id,
            a.character_id_used as acting, d.source_character_id as source,
            exists (select 1 from status_effects e where e.game_id = d.game_id and e.player_id = d.player_id and e.phase = d.phase
                    and e.step_action_id is not distinct from d.step_action_id and e.effect = 'appears_dead') as has_appears_dead
     from deaths d left join night_actions a on a.id = d.step_action_id
     where d.game_id = $1 order by d.created_at, d.id`, [gameId]);

  // The appearance mark belongs to the first death of this player in that step (or phase, by hand).
  const deathGroup = (d: (typeof deaths)[number]) => `${d.player_id} ${d.phase} ${d.step_action_id ?? ''}`;
  const landed = realDeaths(
    deaths.map(d => ({ ...d, seatId: deathGroup(d) })),
    deaths.filter(d => d.has_appears_dead).map(d => ({ seatId: deathGroup(d), effect: 'appears_dead' })),
  );

  // Generic steps can be confirmed in any order. Keep saved order within each step and in nights with only the kill box.
  const orderedNights = new Set(landed
    .filter(d => d.phase.startsWith('N') && d.acting !== null && !usesKillBox(d.acting))
    .map(d => d.phase));
  const nightsWithManualDeaths = [...orderedNights].filter(p => landed.some(d => d.phase === p && d.acting === null));
  const atDusk = new Map(await Promise.all(nightsWithManualDeaths.map(async p => [p, await loadSnapshot(db, gameId, p)] as const)));
  const orderOf = (d: (typeof landed)[number]) => {
    if (!orderedNights.has(d.phase)) return 0;
    return d.acting === null ? placeWithoutStep(d.phase, d.source, atDusk.get(d.phase) ?? []) : stepOrder(d.phase, d.acting);
  };
  const newestFirst = landed.reverse().sort((a, b) => phaseRank(b.phase) - phaseRank(a.phase) || orderOf(b) - orderOf(a));

  // How the most recent Demon died (a starpassed Imp's seat still says imp).
  const demonPlayers = new Set(seats.filter(s => getCharacter(s.characterId).team === 'demon').map(s => s.playerId));
  const travellerPlayers = new Set(seats.filter(s => getCharacter(s.characterId).team === 'traveller').map(s => s.playerId));
  const demonDeath = newestFirst.find(d => demonPlayers.has(d.player_id));

  // A character whose team loses if they are executed (the Saint), executed today.
  const saint = isDay ? seats.find(s => moduleFor(s.characterId).loseIfExecuted
    && newestFirst.some(d => d.player_id === s.playerId && d.phase === phase && d.cause === 'execution')) : undefined;
  const executedAlignment = extraDay?.endsOnPhase === phase
    ? seats.find(s => s.playerId === executedPlayer)?.alignment ?? null
    : null;

  return suggestWin({
    seats,
    isDay,
    phase,
    demonDeathCause: demonDeath?.cause ?? null,
    lastDeathCause: newestFirst.find(d => !travellerPlayers.has(d.player_id))?.cause ?? null,
    saintExecutedToday: saint ? { impaired: saint.impaired } : null,
    executedToday: executedPlayer !== null,
    extraDay: extraDay ? { phase: extraDay.endsOnPhase, executedAlignment } : null,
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
      'select count(*)::int as alive from seats where game_id = $1 and is_alive and traveller_departed_at is null', [gameId]);
    await tx.query(
      `update games set status = 'ended', ended_at = now(), winning_team = $2, win_reason = $3, notes = $4,
                        final_day = $5, final_alive_count = $6, day_timer_ends_at = null
       where id = $1`,
      [gameId, input.winningTeam, input.winReason, input.notes, final_day, alive]);
    await tx.query(
      `update seats set final_character_id = current_character_id, final_alignment = current_alignment,
                       survived = case when traveller_departed_at is null then is_alive end
       where game_id = $1`, [gameId]);
    await tx.query('update night_prompts set closed_at = now() where game_id = $1 and closed_at is null', [gameId]);
    await cancelOpenExile(tx, gameId);
    await tx.query('update phases set ended_at = now() where game_id = $1 and ended_at is null', [gameId]);
    await logEvent(tx, { gameId, phase: game.current_phase, actor: 'st', type: 'game_ended', payload: input });
    const { rows } = await tx.query<{ channel_key: string }>('select channel_key from seats where game_id = $1', [gameId]);
    return { ring: [...rows.map(r => r.channel_key), game.st_channel_key, game.table_channel_key] };
  });
}
