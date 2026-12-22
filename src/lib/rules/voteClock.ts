/**
 * Voting on the phone, around the circle. Pure: worked out from when the vote started and when
 * each voter tapped, so the server needs no timers.
 */

/** Each voter's turn. No tap in time counts as no. */
export const VOTE_TURN_MS = 10_000;

/**
 * Who votes, in order: the seat after the nominee first, clockwise, the nominee last.
 * Only seats that can vote (alive, or dead with their ghost vote unused).
 */
export function voteOrder(seats: { seatId: string; seatNumber: number; eligible: boolean }[], nomineeSeatId: string): string[] {
  const sorted = [...seats].sort((a, b) => a.seatNumber - b.seatNumber);
  const at = sorted.findIndex(s => s.seatId === nomineeSeatId);
  const circle = [...sorted.slice(at + 1), ...sorted.slice(0, at + 1)];
  return circle.filter(s => s.eligible).map(s => s.seatId);
}

export interface VoteTap { seatId: string; yes: boolean; at: number }

export interface VoteClock {
  done: boolean;
  /** Whose turn it is now; null once done. */
  currentSeatId: string | null;
  turnEndsAt: number | null;
  /** Every vote decided so far, in order. `at` is null for a turn that ran out. */
  settled: { seatId: string; yes: boolean; at: number | null }[];
}

export function voteClock(order: string[], startedAt: number, taps: VoteTap[], now: number, departures?: ReadonlyMap<string, number>): VoteClock {
  const settled: VoteClock['settled'] = [];
  let turnStart = startedAt;
  for (const seatId of order) {
    const ends = turnStart + VOTE_TURN_MS;
    const leftAt = departures?.get(seatId);
    const deadline = Math.min(ends, leftAt ?? ends);
    const tap = taps.find(t => t.seatId === seatId && t.at >= turnStart && t.at <= deadline);
    if (tap) {
      settled.push({ seatId, yes: tap.yes, at: tap.at });
      turnStart = tap.at;
    } else if (now > ends || (leftAt !== undefined && now >= leftAt)) {
      settled.push({ seatId, yes: false, at: null });
      turnStart = Math.max(turnStart, deadline);
    } else {
      return { done: false, currentSeatId: seatId, turnEndsAt: ends, settled };
    }
  }
  return { done: true, currentSeatId: null, turnEndsAt: null, settled };
}
