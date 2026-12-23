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
 * The seat whose health an effect waits on, or null. Being drunk or poisoned by your own doing
 * waits on nobody: a Sailor who drank alone does not sober up because they are drunk.
 */
function waitsOn(e: ActiveEffect): string | null {
  return e.needsHealthySource && !(sickens(e) && e.sourceSeatId === e.seatId) ? e.sourceSeatId : null;
}

/**
 * Which poisoned and drunk effects count. One that needs a healthy source pauses while something
 * that counts makes its source unhealthy, so this follows the chain: the Sailor makes the Innkeeper
 * drunk, so the player the Innkeeper made drunk is sober. In a loop (two players who make each other
 * drunk) nothing decides who is first, so the oldest of those effects counts (`effects` is oldest
 * first). Each round decides at least one effect and never takes it back, so it always ends.
 */
function decideSicknessChain(effects: ActiveEffect[]): Map<ActiveEffect, boolean> {
  const decided = new Map<ActiveEffect, boolean>();
  let open = effects.filter(sickens);
  const all = open;
  while (open.length > 0) {
    const before = open.length;
    for (const e of open) {
      const source = waitsOn(e);
      const onSource = source === null ? [] : all.filter(x => x.seatId === source).map(x => decided.get(x));
      if (onSource.includes(true)) decided.set(e, false);
      else if (onSource.every(counts => counts === false)) decided.set(e, true);
    }
    open = open.filter(e => !decided.has(e));
    if (open.length === before) decided.set(open[0], true);
    open = open.filter(e => !decided.has(e));
  }
  return decided;
}

function decideSickness(effects: ActiveEffect[]): Map<ActiveEffect, boolean> {
  const sober = effects.filter(e => e.effect === 'sober');
  if (!sober.length) return decideSicknessChain(effects);
  const baseline = decideSicknessChain(effects);
  const impaired = new Set([...baseline].filter(([, counts]) => counts).map(([e]) => e.seatId));
  const immune = new Set(sober.filter(e => !e.needsHealthySource || !e.sourceSeatId || !impaired.has(e.sourceSeatId)).map(e => e.seatId));
  return decideSicknessChain(effects.filter(e => !sickens(e) || !immune.has(e.seatId)));
}

export function canUseAbility(seat: Pick<SeatState, 'alive' | 'regainedAbility'>): boolean {
  return seat.alive || seat.regainedAbility === true;
}

/** Whether a seat is poisoned or drunk right now, by an effect that counts. Pass every effect in play. */
export function isImpaired(seatId: string, effects: ActiveEffect[]): boolean {
  return [...decideSickness(effects)].some(([e, counts]) => counts && e.seatId === seatId);
}

/** Whether an effect counts right now: one that needs a healthy source is paused while its source is poisoned or drunk. */
export function effectCounts(e: ActiveEffect, effects: ActiveEffect[]): boolean {
  const source = waitsOn(e);
  if (sickens(e) && effects.includes(e)) return decideSickness(effects).get(e) ?? false;
  return source === null || !isImpaired(source, effects);
}

/**
 * Not poisoned, not drunk, and not a character whose ability never works (the Drunk). Pass every
 * effect in play, not only the seat's own: whether one counts can depend on another seat's health.
 */
export function isHealthy(seat: Pick<SeatState, 'seatId' | 'characterId'>, effects: ActiveEffect[]): boolean {
  if (!neverWorksOf) throw new Error('The ability registry has not been loaded');
  return !neverWorksOf(seat.characterId) && !isImpaired(seat.seatId, effects);
}

/**
 * The effects that still hold. An effect that needs a live source (the Poisoner's poison) ends
 * once its source seat is dead or no longer holds that character. An effect with no source (the
 * Storyteller's own call) never ends this way.
 */
export function liveEffects(effects: ActiveEffect[], seats: Pick<SeatState, 'seatId' | 'characterId' | 'alive' | 'abilityCharacterId' | 'regainedAbility'>[]): ActiveEffect[] {
  return effects.filter(e => {
    if (!e.needsLiveSource || e.sourceSeatId === null) return true;
    const source = seats.find(s => s.seatId === e.sourceSeatId);
    return !!source && canUseAbility(source) && (e.sourceCharacterId === null || source.characterId === e.sourceCharacterId
      || source.abilityCharacterId === e.sourceCharacterId);
  });
}

/** Effects from a previous life end, including the mark that a once-per-game ability was used. */
export function endedByRevival(e: ActiveEffect, seatId: string): boolean {
  return (e.needsLiveSource && e.sourceSeatId === seatId) || (e.effect === 'used' && e.seatId === seatId);
}

export function reviveSeat<T extends { seats: SeatState[]; effects: ActiveEffect[] }>(state: T, seatId: string): T {
  if (!state.seats.some(s => s.seatId === seatId && !s.alive)) return state;
  return {
    ...state,
    seats: state.seats.map(s => s.seatId === seatId ? { ...s, alive: true } : s),
    effects: state.effects.filter(e => !endedByRevival(e, seatId)),
  };
}
