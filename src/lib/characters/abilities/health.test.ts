import { describe, it, expect } from 'vitest';
import { nightFacts, type FactSeat } from '@/lib/rules/nightFacts';
import { isHealthy, liveEffects } from './health';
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
    it('looks one level deep: what makes the source unhealthy is taken as it is', () => {
      const onInnkeeper: ActiveEffect = { ...effect('i', 'drunk', { seatId: 's', characterId: 'sailor' }), needsHealthySource: true };
      expect(isHealthy(seat('e', 'empath'), [fromInnkeeper, onInnkeeper, effect('s', 'poisoned')])).toBe(true);
    });
    it('counts when it has no source seat', () => {
      expect(isHealthy(seat('e', 'empath'), [{ ...effect('e', 'drunk'), needsHealthySource: true }])).toBe(false);
    });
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
