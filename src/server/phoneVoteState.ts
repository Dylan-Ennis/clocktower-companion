import { charactersForScript } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { voteClock, type VoteClock } from '@/lib/rules/voteClock';
import type { DaySeatRow, NomRow } from '@/server/day';
import type { Db } from '@/server/db';

/** Use the public script, never the assigned roles, so a hand control can't give away a Butler. */
export function supportsHandSignals(scriptId: string, customRoleIds: string[] | null): boolean {
  return charactersForScript(scriptId, customRoleIds).some(c => moduleFor(c.id).autoEffect?.effect === 'master');
}

export type Ballot = { voter_id: string; voted_yes: boolean; voted_at: Date | string | null; weight: number };

/** The same live tally on the phones and the laptop. A Traveller can change the weight of a single Yes. */
export function phoneVoteState(n: NomRow, seats: DaySeatRow[], rows: Ballot[], now: Date) {
  const seatOfPlayer = new Map(seats.map(s => [s.playerId, s.seatId]));
  const taps = rows.flatMap(r => r.voted_at === null ? [] : [{
    seatId: seatOfPlayer.get(r.voter_id)!, yes: r.voted_yes, at: new Date(r.voted_at).getTime(),
  }]);
  const departed = new Map(Object.entries(n.voting_departures).map(([id, at]) => [id, new Date(at).getTime()]));
  for (const seat of seats) {
    if (seat.departedAt && !departed.has(seat.seatId)) departed.set(seat.seatId, new Date(seat.departedAt).getTime());
  }
  const clock = voteClock(n.voting_order ?? [], new Date(n.voting_started_at!).getTime(), taps, now.getTime(), departed);
  const voteCount = rows.reduce((total, row) => total + (row.voted_yes ? row.weight : 0), 0);
  return { clock, voteCount };
}

/** A hand is a public signal, separate from the ballot. Only the latest signal for this nomination matters. */
export async function raisedHands(db: Db, gameId: string, n: NomRow, seats: DaySeatRow[], clock: VoteClock): Promise<string[]> {
  if (clock.done) return [];
  const { rows } = await db.query<{ seat_id: string; raised: boolean }>(
    `select distinct on (actor) payload->>'seatId' as seat_id, payload->>'raised' = 'true' as raised
       from events where game_id = $1 and phase = $2 and type = 'phone_vote_hand' and payload->>'nominationId' = $3
       order by actor, id desc`, [gameId, n.phase, n.id]);
  const up = new Set(rows.filter(r => r.raised).map(r => r.seat_id));
  const present = new Set(seats.filter(s => !s.departedAt).map(s => s.seatId));
  return (n.voting_order ?? []).slice(clock.settled.length).filter(id => up.has(id) && present.has(id) && !n.voting_departures[id]);
}
