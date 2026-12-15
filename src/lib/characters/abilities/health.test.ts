import { describe, it, expect } from 'vitest';
import { nightFacts, type FactSeat } from '@/lib/rules/nightFacts';
import { effectCounts, isHealthy, liveEffects } from './health';
import './registry'; // installs the lookups isHealthy reads
import type { ActiveEffect, SeatState } from './types';

const seat = (seatId: string, characterId: string, alignment: 'good' | 'evil' = 'good'): SeatState => ({
  seatId, seatNumber: 1, characterId, shownCharacterId: null, alignment, aliveAtDusk: true, alive: true,
});
const effect = (seatId: string, kind: ActiveEffect['effect'], source: { seatId: string; characterId: string } | null = null): ActiveEffect => ({
  seatId, effect: kind, sourceSeatId: source?.seatId ?? null, sourceCharacterId: source?.characterId ?? null, needsLiveSource: source !== null,
});

describe('isHealthy', () => {
  it('a seat with no effects is healthy', () => {
    expect(isHealthy(seat('e', 'empath'), [])).toBe(true);
  });
  it('a poisoned seat is not healthy', () => {
    expect(isHealthy(seat('e', 'empath'), [effect('e', 'poisoned')])).toBe(false);
  });
  it('a drunk effect makes a seat unhealthy', () => {
    expect(isHealthy(seat('e', 'empath'), [effect('e', 'drunk')])).toBe(false);
  });
  it('an effect on another seat, or a harmless one, does not count', () => {
    expect(isHealthy(seat('e', 'empath'), [effect('x', 'poisoned'), effect('e', 'protected')])).toBe(true);
  });
  it('the Drunk is never healthy', () => {
    const drunkAsMonk: SeatState = { ...seat('d', 'drunk'), shownCharacterId: 'monk' };
    expect(isHealthy(drunkAsMonk, [])).toBe(false);
  });

  describe('an effect that needs a healthy source', () => {
    const fromInnkeeper: ActiveEffect = { ...effect('e', 'drunk', { seatId: 'i', characterId: 'innkeeper' }), needsLiveSource: false, needsHealthySource: true };
    it('counts while its source is healthy', () => {
      expect(isHealthy(seat('e', 'empath'), [fromInnkeeper])).toBe(false);
    });
    it('does not count while its source is poisoned or drunk', () => {
      expect(isHealthy(seat('e', 'empath'), [fromInnkeeper, effect('i', 'poisoned')])).toBe(true);
      expect(isHealthy(seat('e', 'empath'), [effect('i', 'drunk'), fromInnkeeper])).toBe(true);
    });
    it('counts when it has no source seat', () => {
      expect(isHealthy(seat('e', 'empath'), [{ ...effect('e', 'drunk'), needsHealthySource: true }])).toBe(false);
    });
  });
});

// Ruling B13: an effect pauses while its source is drunk or poisoned, all the way down the chain.
describe('effects that depend on each other', () => {
  const makes = (from: string, kind: ActiveEffect['effect'], on: string): ActiveEffect =>
    ({ seatId: on, effect: kind, sourceSeatId: from, sourceCharacterId: null, needsLiveSource: true, needsHealthySource: true });
  const healthyOf = (seats: string[], effects: ActiveEffect[]) => seats.filter(s => isHealthy(seat(s, 'empath'), effects));
  /** Every order of a list. */
  const orders = <T,>(items: T[]): T[][] => (items.length < 2 ? [items] : items.flatMap((x, i) => orders(items.filter((_, j) => j !== i)).map(rest => [x, ...rest])));

  it('follows a chain, whatever order the effects are in', () => {
    const [ab, bc, cd] = [makes('a', 'drunk', 'b'), makes('b', 'drunk', 'c'), makes('c', 'poisoned', 'd')];
    for (const effects of orders([ab, bc])) expect(healthyOf(['a', 'b', 'c'], effects)).toEqual(['a', 'c']);
    for (const effects of orders([ab, bc, cd])) expect(healthyOf(['a', 'b', 'c', 'd'], effects)).toEqual(['a', 'c']);
    for (const effects of orders([ab, bc, cd, effect('a', 'poisoned')])) expect(healthyOf(['a', 'b', 'c', 'd'], effects)).toEqual(['b', 'd']);
  });

  it('a seat that made itself drunk stays drunk, and its other effects pause', () => {
    const [self, onB, safe] = [makes('a', 'drunk', 'a'), makes('a', 'drunk', 'b'), makes('a', 'safe', 'a')];
    expect(healthyOf(['a', 'b'], [self, onB])).toEqual(['b']);
    // Only being drunk or poisoned is exempt: an Innkeeper's protection of themself still needs a sober Innkeeper.
    expect(effectCounts(safe, [self, safe])).toBe(false);
  });

  it('a loop ends, with the same answer for every seat whoever is asked first: the oldest effect counts', () => {
    const [ab, ba] = [makes('a', 'drunk', 'b'), makes('b', 'drunk', 'a')];
    expect(healthyOf(['a', 'b'], [ab, ba])).toEqual(['a']);
    expect(healthyOf(['b', 'a'], [ab, ba])).toEqual(['a']);
    expect(healthyOf(['a', 'b'], [ba, ab])).toEqual(['b']);

    const three = [ab, makes('b', 'drunk', 'c'), makes('c', 'drunk', 'a')];
    const first = healthyOf(['a', 'b', 'c'], three);
    for (const asked of orders(['a', 'b', 'c'])) expect(healthyOf(asked, three).sort()).toEqual(first);
    // Something from outside that decides one seat decides the whole loop.
    expect(healthyOf(['a', 'b'], [ab, ba, effect('a', 'poisoned')])).toEqual(['b']);
  });
});

describe('liveEffects', () => {
  const seats = [seat('p', 'poisoner', 'evil'), seat('e', 'empath')];
  const poisonerPoison = effect('e', 'poisoned', { seatId: 'p', characterId: 'poisoner' });
  const stPoison = effect('e', 'poisoned');

  it('keeps the Poisoner’s poison while its source is there', () => {
    expect(liveEffects([poisonerPoison], seats)).toEqual([poisonerPoison]);
  });
  it('drops the Poisoner’s poison once its source is dead', () => {
    expect(liveEffects([poisonerPoison], [{ ...seats[0], alive: false }, seats[1]])).toEqual([]);
  });
  it('drops it when the source seat is no longer that character', () => {
    expect(liveEffects([poisonerPoison], [seat('p', 'imp', 'evil'), seat('e', 'empath')])).toEqual([]);
  });
  it('keeps an effect that outlives its source', () => {
    const lasting = { ...poisonerPoison, needsLiveSource: false };
    expect(liveEffects([lasting], [{ ...seats[0], alive: false }, seats[1]])).toEqual([lasting]);
  });
  it('never drops a Storyteller poison (no source)', () => {
    expect(liveEffects([{ ...stPoison, needsLiveSource: true }], seats)).toHaveLength(1);
  });
});

describe('the Drunk as the Monk, poisoned by the Storyteller', () => {
  it('protects nobody and does not crash', () => {
    const fact = (seatId: string, characterId: string, n: number, actingAs = characterId): FactSeat =>
      ({ seatId, seatNumber: n, characterId, actingAs, aliveAtDusk: true });
    const seats = [fact('poisoner', 'poisoner', 1), fact('drunk', 'drunk', 2, 'monk'), fact('imp', 'imp', 3), fact('empath', 'empath', 4)];
    const f = nightFacts(seats, [{ seatId: 'drunk', actingAs: 'monk', targetSeatIds: ['empath'] }], { drunk: true });
    expect(f.protectedSeatId).toBeNull();
    expect(f.poisonedBy).toEqual({ drunk: 'storyteller' });
    expect(f.worked.drunk).toBe(false);
  });
});
