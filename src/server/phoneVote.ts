import type { Db } from '@/server/db';
import { voteOrder, type VoteClock } from '@/lib/rules/voteClock';
import { addNomination, daySeats, everyone, executionDoneOn, lockDay, nominationsOn, nominationToday, recomputeBlock, requireNominationVote, seatOf, type DaySeatRow, type NomRow } from '@/server/day';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { exileIsOpen } from '@/server/exileRows';
import type { SeatRow } from '@/server/games';
import { nightNumber, type NightGame, type Rings } from '@/server/night';
import { isUuid } from '@/server/sql';
import { normalizeCode } from '@/server/codes';
import { activeTraveller, mayCastBallot } from '@/server/travellerAbilityState';
import { voteThreshold } from '@/lib/rules/day';
import { phoneVoteState, raisedHands, supportsHandSignals, type Ballot } from '@/server/phoneVoteState';

/**
 * Online games: nominating and voting from the phone. Voting goes around the circle, one turn
 * each (see voteClock). Nothing runs on a timer: the vote is worked out from timestamps, and it
 * is closed by the first tap or look after its last turn has ended.
 */

type Clock = { now?: Date };

function requireOnline(game: NightGame): void {
  if (game.play_mode !== 'online') throw new AppError('INVALID_STATE', 'This is an in-person game: nominations and votes happen out loud');
}

/** The vote in progress today (started, not closed), if any. */
const openVote = (noms: NomRow[]) => noms.find(n => n.voting_started_at && !n.voting_closed_at) ?? null;

/** Where a started vote stands at `now`. */
async function readVote(tx: Db, n: NomRow, seats: DaySeatRow[], now: Date) {
  const { rows } = await tx.query<Ballot>(
    'select voter_id, voted_yes, voted_at, weight from votes where nomination_id = $1 and voted_at is not null', [n.id]);
  return phoneVoteState(n, seats, rows, now);
}

/** Saves the missed turns as no, the count, and the block. */
async function closeVote(tx: Db, gameId: string, phase: string, n: NomRow, clock: VoteClock, seats: DaySeatRow[], now: Date): Promise<void> {
  const playerOfSeat = new Map(seats.map(s => [s.seatId, s.playerId]));
  for (const v of clock.settled.filter(v => v.at === null)) {
    await tx.query('insert into votes (nomination_id, voter_id, voted_yes) values ($1, $2, false)', [n.id, playerOfSeat.get(v.seatId)]);
  }
  const { rows: [{ count }] } = await tx.query<{ count: number }>(
    'select coalesce(sum(weight) filter (where voted_yes), 0)::int as count from votes where nomination_id = $1', [n.id]);
  await tx.query('update nominations set vote_count = $2, voting_closed_at = $3, tallied_at = $3 where id = $1', [n.id, count, now]);
  await recomputeBlock(tx, gameId, phase);
  await logEvent(tx, { gameId, phase, actor: 'system', type: 'phone_vote_closed', payload: { nominationId: n.id, voteCount: count } });
}

export async function nominateFromPhone(db: Db, seat: SeatRow, nomineeSeatId: string): Promise<Rings> {
  const { rows: [g] } = await db.query<{ play_mode: string }>('select play_mode::text as play_mode from games where id = $1', [seat.gameId]);
  if (g?.play_mode !== 'online') throw new AppError('INVALID_STATE', 'This is an in-person game: nominations happen out loud');
  return addNomination(db, seat.gameId, seat.id, nomineeSeatId, { byPhone: true });
}

/** The Storyteller opens the vote on a nomination. One at a time. */
export async function startVote(db: Db, gameId: string, nominationId: string, clock: Clock = {}): Promise<Rings> {
  const now = clock.now ?? new Date();
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    requireOnline(game);
    const n = await nominationToday(tx, gameId, phase, nominationId);
    if (n.voting_started_at) throw new AppError('INVALID_STATE', 'This vote has already happened');
    if (n.executed || n.judgment) throw new AppError('INVALID_STATE', 'This nomination has already been decided');
    if (n.nominee_departed) throw new AppError('INVALID_STATE', 'The nominated player has left the game');
    await requireNominationVote(tx, gameId, n, seats);
    if (!n.additional_execution && await executionDoneOn(tx, gameId, phase)) throw new AppError('INVALID_STATE', 'Today’s execution is done.');
    if (openVote(await nominationsOn(tx, gameId, phase))) throw new AppError('INVALID_STATE', 'Another vote is still going');
    if (await exileIsOpen(tx, gameId)) throw new AppError('INVALID_STATE', 'Close the exile first');
    const nominee = seats.find(s => s.playerId === n.nominee_id)!;
    const voudon = activeTraveller(seats, 'voudon')?.seatId;
    const order = voteOrder(seats.map(s => ({
      seatId: s.seatId, seatNumber: s.seatNumber, eligible: mayCastBallot(s, voudon),
    })), nominee.seatId);
    await tx.query('delete from votes where nomination_id = $1', [n.id]);
    await tx.query('update nominations set voting_started_at = $2, voting_order = $3, vote_count = 0, threshold_needed = $4 where id = $1',
      [n.id, now, order, voudon ? 1 : voteThreshold(n.alive_count)]);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'phone_vote_started', payload: { nominationId: n.id, order } });
    return { ring: everyone(game, seats) };
  });
}

/** A waiting player can show or lower a hand. This never casts a vote or advances the clock. */
export async function setVoteHand(db: Db, seat: SeatRow, nominationId: string, raised: boolean, clock: Clock = {}): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, seat.gameId);
    requireOnline(game);
    if (!supportsHandSignals(game.script_id, game.custom_role_ids)) throw new AppError('INVALID_STATE', 'Hand signals are unavailable');
    const n = await nominationToday(tx, seat.gameId, phase, nominationId);
    if (!n.voting_started_at || n.voting_closed_at) throw new AppError('INVALID_STATE', 'This vote is not open');
    const { clock: current } = await readVote(tx, n, seats, clock.now ?? new Date());
    const index = n.voting_order?.indexOf(seat.id) ?? -1;
    const me = seatOf(seats, seat.id);
    if (index <= current.settled.length || n.voting_departures[seat.id] || !mayCastBallot(me, activeTraveller(seats, 'voudon')?.seatId)) {
      throw new AppError('BAD_REQUEST', 'You can only signal before your turn');
    }
    await logEvent(tx, {
      gameId: seat.gameId, phase, actor: `seat:${seat.id}`, type: 'phone_vote_hand',
      payload: { nominationId, seatId: seat.id, raised },
    });
    return { ring: everyone(game, seats) };
  });
}

/** A player's vote, on their turn only. A dead player's yes uses their ghost vote. */
export async function castVote(db: Db, seat: SeatRow, nominationId: string, yes: boolean, clock: Clock = {}): Promise<Rings> {
  const now = clock.now ?? new Date();
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, seat.gameId);
    requireOnline(game);
    const n = await nominationToday(tx, seat.gameId, phase, nominationId);
    if (!n.voting_started_at || n.voting_closed_at) throw new AppError('INVALID_STATE', 'This vote is not open');
    const { clock: before } = await readVote(tx, n, seats, now);
    if (before.currentSeatId !== seat.id) throw new AppError('BAD_REQUEST', "It isn't your turn");
    const me = seatOf(seats, seat.id);
    const voudon = activeTraveller(seats, 'voudon')?.seatId;
    if (yes && !mayCastBallot(me, voudon)) throw new AppError('BAD_REQUEST', 'This seat cannot vote on this nomination');
    const ghost = yes && !me.publiclyAlive && !voudon;
    const beggar = yes && me.publiclyAlive && me.beggarTokens !== undefined;
    await tx.query(
      `insert into votes (nomination_id, voter_id, voted_yes, was_ghost_vote, voted_at, weight, beggar_spent_at)
       values ($1, $2, $3, $4, $5::timestamptz, $6, case when $7::boolean then $5::timestamptz end)`,
      [n.id, me.playerId, yes, ghost, now, me.voteWeight ?? 1, beggar]);
    if (ghost) await tx.query('update seats set ghost_vote_used = true where id = $1', [me.seatId]);
    const { clock: after } = await readVote(tx, n, seats, now);
    if (after.done) await closeVote(tx, seat.gameId, phase, n, after, seats, now);
    return { ring: everyone(game, seats) };
  });
}

/**
 * Closes today's vote if its last turn has ended. Cheap when there is nothing to do. Only while the
 * game runs: a vote cut short by the end of the game stays as it was (started, never closed).
 */
export async function settleDueVote(db: Db, gameId: string, clock: Clock = {}): Promise<Rings> {
  const now = clock.now ?? new Date();
  if (!isUuid(gameId)) return { ring: [] };
  const { rows: [due] } = await db.query<{ id: string }>(
    `select n.id from nominations n join games g on g.id = n.game_id and g.current_phase = n.phase
     where n.game_id = $1 and g.status = 'in_progress' and n.voting_started_at is not null and n.voting_closed_at is null limit 1`, [gameId]);
  if (!due) return { ring: [] };
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const n = openVote(await nominationsOn(tx, gameId, phase));
    if (!n) return { ring: [] };
    const { clock: c } = await readVote(tx, n, seats, now);
    if (!c.done) return { ring: [] };
    await closeVote(tx, gameId, phase, n, c, seats, now);
    return { ring: everyone(game, seats) };
  });
}

/** The vote in progress, for screens: worked out live, so it counts down without any writes. */
export async function voteNow(db: Db, gameId: string, phase: string, now: Date, showHands = false) {
  const n = openVote(await nominationsOn(db, gameId, phase));
  if (!n) return null;
  const seats = await daySeats(db, gameId, nightNumber(phase));
  const { clock, voteCount } = await readVote(db, n, seats, now);
  const raisedSeatIds = showHands ? await raisedHands(db, gameId, n, seats, clock) : undefined;
  return { nominationId: n.id, clock, voteCount, seats, raisedSeatIds };
}

/** The nomination being voted on right now, for phones that only send a yes or no. */
export async function openNominationId(db: Db, gameId: string): Promise<string | null> {
  if (!isUuid(gameId)) return null;
  const { rows: [n] } = await db.query<{ id: string }>(
    `select n.id from nominations n join games g on g.id = n.game_id and g.current_phase = n.phase
     where n.game_id = $1 and g.status = 'in_progress' and n.voting_started_at is not null and n.voting_closed_at is null limit 1`, [gameId]);
  return n?.id ?? null;
}

/** settleDueVote for the newest game with this room code (the table screen knows only the code). */
export async function settleDueVoteForRoom(db: Db, roomCode: string): Promise<Rings> {
  const { rows: [g] } = await db.query<{ id: string }>(
    'select id from games where room_code = $1 order by created_at desc, id desc limit 1', [normalizeCode(roomCode)]);
  return g ? settleDueVote(db, g.id) : { ring: [] };
}
