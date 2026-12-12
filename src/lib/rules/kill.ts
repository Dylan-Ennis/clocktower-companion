/**
 * The Imp's kill, for the Storyteller's night screen. The rules live in the Imp module
 * (`imp.resolve`) and the Soldier, Mayor and Scarlet Woman modules; these functions keep the
 * shapes the server and its tests already use.
 */
import { getCharacter } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { starpassTo } from '@/lib/characters/abilities/tb/imp';
import type { ActiveEffect, NightState, SeatState } from '@/lib/characters/abilities/types';
import type { FactSeat, NightFacts } from '@/lib/rules/nightFacts';

export { deathBlockedBy } from '@/lib/characters/abilities/deaths';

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

const poisoned = (seatId: string): ActiveEffect =>
  ({ seatId, effect: 'poisoned', sourceSeatId: null, sourceCharacterId: null, needsLiveSource: false });

/**
 * The night as the Imp module reads it, rebuilt from the dusk seats. A seat whose ability did
 * not work gets a `poisoned` effect, so `isHealthy` gives the same answer; the night number and
 * alignments are not read by the kill.
 */
function stateFrom(seats: FactSeat[], unhealthy: (seatId: string) => boolean, effects: ActiveEffect[] = []): NightState {
  return {
    night: 0,
    seats: seats.map((s): SeatState => ({
      seatId: s.seatId,
      seatNumber: s.seatNumber,
      characterId: s.characterId,
      shownCharacterId: s.actingAs !== s.characterId ? s.actingAs : null,
      alignment: getCharacter(s.characterId).defaultAlignment,
      aliveAtDusk: s.aliveAtDusk,
    })),
    effects: [...seats.filter(s => unhealthy(s.seatId)).map(s => poisoned(s.seatId)), ...effects],
  };
}

/**
 * Who becomes the Imp when the Imp kills themself: the Scarlet Woman if she was alive, her
 * ability works (not poisoned) and 5 or more players were alive at dusk, otherwise the first
 * living Minion by seat number.
 */
export function starpassCandidate(seats: FactSeat[], impSeatId: string, worked: Record<string, boolean> = {}): string | null {
  return starpassTo(stateFrom(seats, id => worked[id] === false), impSeatId);
}

/** The pre-filled result of the Imp's kill. The ST confirms or changes it. */
export function suggestKill(impSeatId: string, targetSeatId: string, seats: FactSeat[], facts: NightFacts): KillSuggestion {
  // NightFacts keeps only the Monk's target, not who protected it.
  const shield: ActiveEffect[] = facts.protectedSeatId === null ? [] : [{
    seatId: facts.protectedSeatId, effect: 'protected', sourceSeatId: null, sourceCharacterId: 'monk', needsLiveSource: false,
  }];
  const state = stateFrom(seats, id => !facts.worked[id], shield);
  const r = moduleFor('imp').resolve!({ seatId: impSeatId, actingAs: 'imp', targetSeatIds: [targetSeatId] }, state);
  return {
    outcome: r.outcome as KillOutcome,
    diedSeatId: r.deaths[0]?.seatId ?? null,
    newImpSeatId: r.roleChanges[0]?.seatId ?? null,
    mayorTargeted: r.choices.includes('death_redirect'),
  };
}
