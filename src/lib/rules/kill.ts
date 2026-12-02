import { getCharacter } from '@/lib/characters';
import type { FactSeat, NightFacts } from '@/lib/rules/nightFacts';

export type KillOutcome =
  | 'kill_succeeded'
  | 'blocked_by_monk'
  | 'blocked_by_soldier'
  | 'mayor_redirect'
  | 'poisoned_no_effect'
  | 'recorded';

export const KILL_OUTCOMES: readonly KillOutcome[] = [
  'kill_succeeded', 'blocked_by_monk', 'blocked_by_soldier', 'mayor_redirect', 'poisoned_no_effect', 'recorded',
];

export interface KillSuggestion {
  outcome: KillOutcome;
  diedSeatId: string | null;
  /** Set when the Imp chose themself: who the pre-fill makes the new Imp. */
  newImpSeatId: string | null;
  /** The target is a working Mayor, so the ST may pick someone else to die. */
  mayorTargeted: boolean;
}

/**
 * Who becomes the Imp when the Imp kills themself: the Scarlet Woman if she was alive, her
 * ability works (not poisoned) and 5 or more players were alive at dusk, otherwise the first
 * living Minion by seat number.
 */
export function starpassCandidate(seats: FactSeat[], impSeatId: string, worked: Record<string, boolean> = {}): string | null {
  const alive = seats.filter(s => s.aliveAtDusk);
  const minions = alive
    .filter(s => s.seatId !== impSeatId && getCharacter(s.characterId).team === 'minion')
    .sort((a, b) => a.seatNumber - b.seatNumber);
  const scarletWoman = minions.find(s => s.characterId === 'scarletwoman' && worked[s.seatId] !== false);
  if (scarletWoman && alive.length >= 5) return scarletWoman.seatId;
  return minions[0]?.seatId ?? null;
}

/** The pre-filled result of the Imp's kill. The ST confirms or changes it. */
export function suggestKill(impSeatId: string, targetSeatId: string, seats: FactSeat[], facts: NightFacts): KillSuggestion {
  const none = { diedSeatId: null, newImpSeatId: null, mayorTargeted: false };
  if (!facts.worked[impSeatId]) return { outcome: 'poisoned_no_effect', ...none };
  const target = seats.find(s => s.seatId === targetSeatId);
  if (!target || !target.aliveAtDusk) return { outcome: 'recorded', ...none };
  // The Monk's protection also stops an Imp who chooses themself.
  if (facts.protectedSeatId === targetSeatId) return { outcome: 'blocked_by_monk', ...none };
  if (targetSeatId === impSeatId) {
    return { outcome: 'kill_succeeded', diedSeatId: impSeatId, newImpSeatId: starpassCandidate(seats, impSeatId, facts.worked), mayorTargeted: false };
  }
  const works = facts.worked[targetSeatId];
  if (target.characterId === 'soldier' && works) return { outcome: 'blocked_by_soldier', ...none };
  return {
    outcome: 'kill_succeeded',
    diedSeatId: targetSeatId,
    newImpSeatId: null,
    mayorTargeted: target.characterId === 'mayor' && works,
  };
}
