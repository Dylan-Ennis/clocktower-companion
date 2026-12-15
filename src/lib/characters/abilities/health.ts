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

const sickens = (e: ActiveEffect) => e.effect === 'poisoned' || e.effect === 'drunk';

/**
 * Whether an effect counts right now. One that needs a healthy source does not while its source
 * seat is poisoned or drunk. One level only: what makes the source unhealthy is taken as it is.
 */
export function effectCounts(e: ActiveEffect, effects: ActiveEffect[]): boolean {
  if (!e.needsHealthySource || e.sourceSeatId === null) return true;
  return !effects.some(x => x.seatId === e.sourceSeatId && sickens(x));
}

/**
 * Not poisoned, not drunk, and not a character whose ability never works (the Drunk). Pass every
 * effect in play, not only the seat's own: whether one counts can depend on its source's health.
 */
export function isHealthy(seat: Pick<SeatState, 'seatId' | 'characterId'>, effects: ActiveEffect[]): boolean {
  if (!neverWorksOf) throw new Error('The ability registry has not been loaded');
  if (neverWorksOf(seat.characterId)) return false;
  return !effects.some(e => e.seatId === seat.seatId && sickens(e) && effectCounts(e, effects));
}

/**
 * The effects that still hold. An effect that needs a live source (the Poisoner's poison) ends
 * once its source seat is dead or no longer holds that character. An effect with no source (the
 * Storyteller's own call) never ends this way.
 */
export function liveEffects(effects: ActiveEffect[], seats: Pick<SeatState, 'seatId' | 'characterId' | 'alive'>[]): ActiveEffect[] {
  return effects.filter(e => {
    if (!e.needsLiveSource || e.sourceSeatId === null) return true;
    const source = seats.find(s => s.seatId === e.sourceSeatId);
    return !!source && source.alive && (e.sourceCharacterId === null || source.characterId === e.sourceCharacterId);
  });
}
