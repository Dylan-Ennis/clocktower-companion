/**
 * How long an effect lasts: the one lifetime rule, for the night and the day. It only says
 * whether an effect is active in a phase. Whether an active effect counts right now (its source
 * alive, its source healthy) is health.ts's question. Character modules may import this file: it
 * never imports the registry.
 */
import type { ActiveEffect, EffectKind } from './types';

/** Effects that last for the rest of the game. */
export const PERMANENT_EFFECTS: readonly EffectKind[] = ['used', 'grandchild', 'appears_dead', 'red_herring'];

/** What the Storyteller can put on a player, or take off, by hand. */
export const HAND_CONDITIONS = ['poisoned', 'drunk'] as const;
export type HandCondition = (typeof HAND_CONDITIONS)[number];

/** The `ends_phase` of an effect that lasts until the Storyteller takes it off: later than any game goes. */
export const UNTIL_REMOVED = 'D99';

const numberOf = (phase: string): number => Number(phase.slice(1));

/** Order of phases: N1 < D1 < N2 < D2 … */
export function phaseRank(phase: string): number {
  return numberOf(phase) * 2 + (phase.startsWith('D') ? 1 : 0);
}

/** The day that follows a night: 3 → 'D3'. */
export function dayOf(night: number): string {
  return `D${night}`;
}

/** The night this many nights after a phase's own: ('N2', 1) → 'N3'. */
export function nightAfter(phase: string, nights: number): string {
  return `N${numberOf(phase) + nights}`;
}

/**
 * Whether an effect made in `e.phase` is active in `phase`. A permanent kind always is. With an
 * end, it runs from its own phase through that end. Without one, it lasts its own phase only,
 * except that poison and a choice of master also last through the following day.
 */
export function effectActiveIn(e: { phase: string; effect: EffectKind; endsPhase: string | null; permanent?: boolean }, phase: string): boolean {
  if (PERMANENT_EFFECTS.includes(e.effect)) return true;
  if (e.endsPhase !== null) return phaseRank(e.phase) <= phaseRank(phase) && phaseRank(phase) <= phaseRank(e.endsPhase);
  if (e.permanent) return phaseRank(e.phase) <= phaseRank(phase);
  const throughDay = e.effect === 'poisoned' || e.effect === 'master';
  return phase === e.phase || (throughDay && e.phase.startsWith('N') && phase === dayOf(numberOf(e.phase)));
}

/** Whether a player looks dead but is really alive (the Zombuul after its first death). For the table they are dead. */
export function appearsDead(seatId: string, effects: Pick<ActiveEffect, 'seatId' | 'effect'>[]): boolean {
  return effects.some(e => e.seatId === seatId && e.effect === 'appears_dead');
}

/** Poison from the Storyteller's own call: it has no source, so it never ends early. */
export function storytellerPoison(seatId: string): ActiveEffect {
  return { seatId, effect: 'poisoned', sourceSeatId: null, sourceCharacterId: null, needsLiveSource: false };
}
