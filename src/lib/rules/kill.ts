/**
 * The Demon's kill, for the Storyteller's night screen. The rules live in the Demon's module
 * (its `resolve`) and in the modules that stop, move or take over a death; these functions keep
 * the shapes the server and its tests already use.
 */
import { getCharacter } from '@/lib/characters';
import { starpassTargets } from '@/lib/characters/abilities/deaths';
import { moduleFor, moduleOrNull } from '@/lib/characters/abilities/registry';
import type { ActiveEffect, NightState, Resolution, SeatState } from '@/lib/characters/abilities/types';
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
      alive: s.aliveAtDusk,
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
  return starpassCandidates(seats, impSeatId, worked)[0] ?? null;
}

export function starpassCandidates(seats: FactSeat[], impSeatId: string, worked: Record<string, boolean>): string[] {
  return starpassTargets(stateFrom(seats, id => worked[id] === false), impSeatId);
}

/** Whether this character is a Demon whose module resolves a kill. */
function killingDemon(characterId: string): boolean {
  return getCharacter(characterId).team === 'demon' && !!moduleOrNull(characterId)?.resolve;
}

/**
 * The protection on the protected seat, as the module that gave it makes it (so the blocker is
 * named by its own `sourceCharacterId`). NightFacts keeps only the protected seat, so this asks
 * each seat whose ability worked what its automatic effect on that seat would be.
 */
function protectionOn(seatId: string, seats: FactSeat[], facts: NightFacts, state: NightState): ActiveEffect {
  for (const s of seats) {
    if (!facts.worked[s.seatId]) continue;
    const made = moduleOrNull(s.actingAs)?.resolveAuto?.({ seatId: s.seatId, actingAs: s.actingAs, targetSeatIds: [seatId] }, state) ?? [];
    const shield = made.find(e => e.effect === 'protected' && e.seatId === seatId);
    if (shield) return shield;
  }
  return { seatId, effect: 'protected', sourceSeatId: null, sourceCharacterId: null, needsLiveSource: false };
}

/** The pre-filled result of the Demon's kill. The ST confirms or changes it. */
export function suggestKill(impSeatId: string, targetSeatId: string, seats: FactSeat[], facts: NightFacts): KillSuggestion {
  const killer = seats.find(s => s.seatId === impSeatId);
  const demon = [killer, ...seats].find((s): s is FactSeat => !!s && killingDemon(s.characterId));
  if (!demon) throw new Error('No Demon in play resolves a kill');
  const unhealthy = (id: string) => !facts.worked[id];
  const shield = facts.protectedSeatId === null ? [] : [protectionOn(facts.protectedSeatId, seats, facts, stateFrom(seats, unhealthy))];
  const state = stateFrom(seats, unhealthy, shield);
  const r = moduleFor(demon.characterId).resolve!({ seatId: impSeatId, actingAs: demon.characterId, targetSeatIds: [targetSeatId] }, state);
  return killSuggestion(r);
}

export function killSuggestion(r: Resolution): KillSuggestion {
  return {
    outcome: r.outcome as KillOutcome,
    diedSeatId: r.deaths[0]?.seatId ?? null,
    newImpSeatId: r.roleChanges[0]?.seatId ?? null,
    mayorTargeted: r.choices.some(c => c.kind === 'death_redirect'),
  };
}
