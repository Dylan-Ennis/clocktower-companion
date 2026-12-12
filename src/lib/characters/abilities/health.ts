/**
 * Whether a seat's ability works ("healthy"), and which effects still hold. Character modules
 * may import this file: it never imports the registry (the registry imports the modules), so
 * the registry hands it the `neverWorks` lookup instead.
 */
import type { ActiveEffect, SeatState } from './types';

let neverWorksOf: ((characterId: string) => boolean) | null = null;

/** Called once by the ability registry, so `isHealthy` can read each module's `neverWorks`. */
export function setNeverWorksLookup(lookup: (characterId: string) => boolean): void {
  neverWorksOf = lookup;
}

/** Not poisoned, not drunk, and not a character whose ability never works (the Drunk). */
export function isHealthy(seat: Pick<SeatState, 'seatId' | 'characterId'>, effects: ActiveEffect[]): boolean {
  if (!neverWorksOf) throw new Error('The ability registry has not been loaded');
  if (neverWorksOf(seat.characterId)) return false;
  return !effects.some(e => e.seatId === seat.seatId && (e.effect === 'poisoned' || e.effect === 'drunk'));
}

/**
 * The effects that still hold. An effect that needs a live source (the Poisoner's poison) ends
 * once `sourceGone` says its source is gone, or once the source seat no longer holds that
 * character. An effect with no source (the Storyteller's own call) never ends this way.
 */
export function liveEffects(effects: ActiveEffect[], seats: SeatState[], sourceGone: (e: ActiveEffect) => boolean): ActiveEffect[] {
  return effects.filter(e => {
    if (!e.needsLiveSource || e.sourceSeatId === null) return true;
    const source = seats.find(s => s.seatId === e.sourceSeatId);
    const changed = !!source && e.sourceCharacterId !== null && source.characterId !== e.sourceCharacterId;
    return !changed && !sourceGone(e);
  });
}
