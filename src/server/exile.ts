import { getCharacter } from '@/lib/characters';
import { exileNeeded } from '@/lib/rules/exile';
import { everyone, killSeat, lockDay, nominationsOn, revertDeath, seatOf, stateNow, type DaySeatRow } from '@/server/day';
import type { Db } from '@/server/db';
import { travellerUsed } from '@/server/travellerAbilityState';
import { deathOutcome } from '@/lib/characters/abilities/deaths';
import { writeEffect } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { exilesOn, type ExileOutcome, type ExileView } from '@/server/exileRows';
import type { SeatRow } from '@/server/games';
import type { Rings } from '@/server/nightLoad';

/**
 * Exiling a Traveller: the whole table decides, the dead included. It is not a nomination or an
 * execution, so it never touches the votes, the ghost votes or the block.
 */

const requireMode = (playMode: string, wanted: 'in_person' | 'online') => {
  if (playMode === wanted) return;
  throw new AppError('INVALID_STATE', wanted === 'online'
    ? 'This is an in-person game: count the hands and enter the number'
    : 'Players answer an exile on their phones in an online game');
};

/** The Traveller up for exile, if they may be called today. */
function callable(seats: DaySeatRow[], travellerSeatId: string, today: ExileView[]): DaySeatRow {
  const traveller = seatOf(seats, travellerSeatId);
  if (getCharacter(traveller.characterId).team !== 'traveller') throw new AppError('BAD_REQUEST', 'Only a Traveller can be exiled');
  if (!traveller.alive) throw new AppError('BAD_REQUEST', 'That Traveller is already dead');
  if (today.some(e => e.outcome === null)) throw new AppError('INVALID_STATE', 'Another exile is still going');
  if (today.some(e => e.travellerSeatId === traveller.seatId && e.outcome !== 'cancelled')) {
    throw new AppError('BAD_REQUEST', 'Their exile was already called today');
  }
  return traveller;
}

const seated = (seats: DaySeatRow[]) => seats.filter(s => !s.departedAt).length;

function outcomeOf(supportCount: number, needed: number, survives: boolean): ExileOutcome {
  if (supportCount >= needed) return survives ? 'passed_survived' : 'passed';
  if (survives) throw new AppError('BAD_REQUEST', 'This exile did not pass');
  return 'failed';
}

async function exileSurvival(
  tx: Db, gameId: string, phase: string, seats: DaySeatRow[], traveller: DaySeatRow, passes: boolean, survives: boolean,
): Promise<{ survives: boolean; effects: string[] }> {
  if (!passes || survives) return { survives, effects: [] };
  if (traveller.travellerType === 'deviant' && !traveller.impaired
      && await travellerUsed(tx, gameId, traveller.seatId, 'deviant', phase)) return { survives: true, effects: [] };
  const state = await stateNow(tx, gameId, phase, seats);
  const result = deathOutcome({ seatId: traveller.seatId, cause: 'exile', sourceSeatId: null, sourceCharacterId: '' }, state);
  if (result.lands) return { survives: false, effects: [] };
  const effects = await Promise.all(result.extraEffects.map(e => writeEffect(tx, {
    gameId, phase, playerId: traveller.playerId, effect: e.effect, endsPhase: e.endsPhase ?? null,
    sourcePlayerId: traveller.playerId, sourceCharacterId: e.sourceCharacterId, stepActionId: null,
  })));
  return { survives: true, effects };
}

/** In person: the Storyteller counted the hands. */
export async function recordExile(
  db: Db, gameId: string, input: { travellerSeatId: string; calledBySeatId: string | null; supportCount: number; survives: boolean },
): Promise<Rings & { exileId: string }> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    requireMode(game.play_mode, 'in_person');
    const traveller = callable(seats, input.travellerSeatId, await exilesOn(tx, gameId, phase));
    const caller = input.calledBySeatId ? seatOf(seats, input.calledBySeatId) : null;
    const players = seated(seats);
    const { supportCount } = input;
    if (!Number.isInteger(supportCount) || supportCount < 0 || supportCount > players) {
      throw new AppError('BAD_REQUEST', `Hands must be between 0 and ${players}`);
    }
    const needed = exileNeeded(players);
    const survival = await exileSurvival(tx, gameId, phase, seats, traveller, supportCount >= needed, input.survives);
    const outcome = outcomeOf(supportCount, needed, survival.survives);
    const { rows: [e] } = await tx.query<{ id: string }>(
      `insert into exiles (game_id, phase, traveller_id, called_by_id, support_count, player_count, needed, outcome, closed_at, applied_effect_ids)
       values ($1, $2, $3, $4, $5, $6, $7, $8, now(), $9) returning id`,
      [gameId, phase, traveller.playerId, caller?.playerId ?? null, supportCount, players, needed, outcome, survival.effects]);
    if (outcome === 'passed') await killSeat(tx, gameId, phase, traveller, 'exile', null, null);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'exile', payload: { exileId: e.id, travellerSeatId: traveller.seatId, supportCount, outcome } });
    return { ring: everyone(game, seats), exileId: e.id };
  });
}

/** Online: any player, even a dead one, or the Storyteller puts a Traveller's exile to the phones. */
export async function callExile(db: Db, gameId: string, travellerSeatId: string, by: { seatId: string } | 'st'): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    requireMode(game.play_mode, 'online');
    const traveller = callable(seats, travellerSeatId, await exilesOn(tx, gameId, phase));
    const caller = by === 'st' ? null : seatOf(seats, by.seatId);
    if ((await nominationsOn(tx, gameId, phase)).some(n => n.voting_started_at && !n.voting_closed_at)) {
      throw new AppError('INVALID_STATE', 'Wait for the vote to finish');
    }
    const players = seated(seats);
    const { rows: [e] } = await tx.query<{ id: string }>(
      `insert into exiles (game_id, phase, traveller_id, called_by_id, player_count, needed) values ($1, $2, $3, $4, $5, $6) returning id`,
      [gameId, phase, traveller.playerId, caller?.playerId ?? null, players, exileNeeded(players)]);
    await logEvent(tx, {
      gameId, phase, actor: caller ? `seat:${caller.seatId}` : 'st', type: 'exile_called', payload: { exileId: e.id, travellerSeatId: traveller.seatId },
    });
    return { ring: everyone(game, seats) };
  });
}

async function openToday(tx: Db, gameId: string, phase: string): Promise<ExileView> {
  const open = (await exilesOn(tx, gameId, phase)).find(e => e.outcome === null);
  if (!open) throw new AppError('INVALID_STATE', 'No exile is going');
  return open;
}

/** A player's answer, which they can change until the exile closes. */
export async function answerExile(db: Db, seat: SeatRow, supported: boolean): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, seat.gameId);
    const open = await openToday(tx, seat.gameId, phase);
    const me = seatOf(seats, seat.id);
    await tx.query(
      `insert into exile_supports (exile_id, player_id, supported, answered_at) values ($1, $2, $3, clock_timestamp())
       on conflict (exile_id, player_id) do update set supported = excluded.supported, answered_at = excluded.answered_at`,
      [open.id, me.playerId, supported]);
    return { ring: everyone(game, seats) };
  });
}

/**
 * The Storyteller closes the open exile. Anyone who hasn't answered doesn't support it.
 * `passes`: what the Storyteller's screen said would happen, so a late answer can't change it unseen.
 */
export async function closeExile(db: Db, gameId: string, survives: boolean, passes?: boolean): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const open = await openToday(tx, gameId, phase);
    if (passes !== undefined && passes !== open.supportCount >= open.needed) {
      throw new AppError('INVALID_STATE', 'The count just changed. Check it, then close again');
    }
    const traveller = seatOf(seats, open.travellerSeatId);
    const survival = await exileSurvival(tx, gameId, phase, seats, traveller, open.supportCount >= open.needed, survives);
    const outcome = outcomeOf(open.supportCount, open.needed, survival.survives);
    await tx.query('update exiles set outcome = $2, support_count = $3, closed_at = now(), applied_effect_ids = $4 where id = $1',
      [open.id, outcome, open.supportCount, survival.effects]);
    if (outcome === 'passed') await killSeat(tx, gameId, phase, seatOf(seats, open.travellerSeatId), 'exile', null, null);
    await logEvent(tx, {
      gameId, phase, actor: 'st', type: 'exile', payload: { exileId: open.id, travellerSeatId: open.travellerSeatId, supportCount: open.supportCount, outcome },
    });
    return { ring: everyone(game, seats) };
  });
}

/** Takes back one of today's exiles, and the death with it, so it can be called again. */
export async function undoExile(db: Db, gameId: string, exileId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const exile = (await exilesOn(tx, gameId, phase)).find(e => e.id === exileId);
    if (!exile) throw new AppError('NOT_FOUND', 'Exile not found');
    await tx.query(
      'delete from status_effects where game_id = $1 and id in (select unnest(applied_effect_ids) from exiles where id = $2)',
      [gameId, exile.id]);
    if (exile.outcome === 'passed') {
      const { playerId } = seats.find(s => s.seatId === exile.travellerSeatId)!;
      const { rows: [death] } = await tx.query<{ id: string }>(
        `select id from deaths where game_id = $1 and phase = $2 and player_id = $3 and cause = 'exile'`, [gameId, phase, playerId]);
      if (death) await revertDeath(tx, gameId, phase, { id: death.id, player_id: playerId, cause: 'exile' });
    }
    await tx.query('delete from exiles where id = $1', [exile.id]);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'exile_undone', payload: { exileId } });
    return { ring: everyone(game, seats) };
  });
}
