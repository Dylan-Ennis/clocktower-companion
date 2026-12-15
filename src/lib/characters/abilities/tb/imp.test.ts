import { describe, it, expect } from 'vitest';
import '../registry'; // installs the lookups isHealthy and the death hooks read
import { moduleFor } from '../registry';
import { deathBlockedBy } from '@/lib/rules/kill';
import type { ActiveEffect, NightState, SeatState } from '../types';

const seat = (characterId: string, n: number, opts: Partial<SeatState> = {}): SeatState => ({
  seatId: characterId, seatNumber: n, characterId, shownCharacterId: null,
  alignment: ['poisoner', 'scarletwoman', 'baron', 'spy', 'imp'].includes(characterId) ? 'evil' : 'good',
  aliveAtDusk: true, alive: true, ...opts,
});
const base: SeatState[] = [
  seat('poisoner', 1), seat('monk', 2), seat('imp', 3), seat('soldier', 4), seat('mayor', 5),
  seat('empath', 6), seat('scarletwoman', 7),
];
const poisoned = (seatId: string): ActiveEffect =>
  ({ seatId, effect: 'poisoned', sourceSeatId: 'poisoner', sourceCharacterId: 'poisoner', needsLiveSource: true });
const protectedBy = (seatId: string): ActiveEffect =>
  ({ seatId, effect: 'protected', sourceSeatId: 'monk', sourceCharacterId: 'monk', needsLiveSource: false });
const dead = (seats: SeatState[], ...ids: string[]) => seats.map(s => (ids.includes(s.seatId) ? { ...s, aliveAtDusk: false, alive: false } : s));

const resolve = (target: string, effects: ActiveEffect[] = [], seats = base) => {
  const state: NightState = { night: 2, seats, effects };
  return moduleFor('imp').resolve!({ seatId: 'imp', actingAs: 'imp', targetSeatIds: [target] }, state);
};

describe('imp.resolve', () => {
  it('kills the chosen player', () => {
    const r = resolve('empath');
    expect(r.outcome).toBe('kill_succeeded');
    expect(r.deaths).toEqual([{ seatId: 'empath', cause: 'demon_kill', sourceCharacterId: 'imp', sourceSeatId: 'imp' }]);
    expect(r.roleChanges).toEqual([]);
    expect(r.choices).toEqual([]);
  });

  it('an Imp choosing themself dies and passes to the Scarlet Woman', () => {
    const r = resolve('imp');
    expect(r.outcome).toBe('kill_succeeded');
    expect(r.deaths).toEqual([{ seatId: 'imp', cause: 'starpass_self_kill', sourceCharacterId: 'imp', sourceSeatId: 'imp' }]);
    expect(r.roleChanges).toEqual([{ seatId: 'scarletwoman', toCharacterId: 'imp', toAlignment: 'evil' }]);
    expect(r.choices).toContainEqual({ kind: 'new_demon' });
  });

  it('with fewer than 5 alive at dusk, passes to the first living Minion by seat number', () => {
    const r = resolve('imp', [], dead(base, 'soldier', 'mayor', 'empath'));
    expect(r.roleChanges).toEqual([{ seatId: 'poisoner', toCharacterId: 'imp', toAlignment: 'evil' }]);
    expect(r.choices).toContainEqual({ kind: 'new_demon' });
  });

  it('skips a poisoned Scarlet Woman', () => {
    expect(resolve('imp', [poisoned('scarletwoman')]).roleChanges.map(c => c.seatId)).toEqual(['poisoner']);
  });

  it('skips a Scarlet Woman dead at dusk', () => {
    expect(resolve('imp', [], dead(base, 'scarletwoman')).roleChanges.map(c => c.seatId)).toEqual(['poisoner']);
  });

  it('with no living Minion, nobody is pre-filled but the ST may still choose', () => {
    const r = resolve('imp', [], dead(base, 'poisoner', 'scarletwoman'));
    expect(r.roleChanges).toEqual([]);
    expect(r.choices).toContainEqual({ kind: 'new_demon' });
  });

  it('the Monk’s protection blocks the kill, even of the Imp themself', () => {
    for (const target of ['empath', 'imp', 'soldier']) {
      const r = resolve(target, [protectedBy(target)]);
      expect(r.outcome).toBe('blocked_by_monk');
      expect(r.deaths).toEqual([]);
      expect(r.roleChanges).toEqual([]);
    }
  });

  it('a healthy Soldier survives; a poisoned one dies', () => {
    expect(resolve('soldier')).toMatchObject({ outcome: 'blocked_by_soldier', deaths: [] });
    expect(resolve('soldier', [poisoned('soldier')])).toMatchObject({ outcome: 'kill_succeeded', deaths: [{ seatId: 'soldier' }] });
  });

  it('the Drunk who thinks they are the Soldier dies', () => {
    const seats = base.map(s => (s.seatId === 'soldier' ? { ...s, characterId: 'drunk', shownCharacterId: 'soldier' } : s));
    expect(resolve('soldier', [], seats)).toMatchObject({ outcome: 'kill_succeeded', deaths: [{ seatId: 'soldier' }] });
  });

  it('a working Mayor dies unless the ST picks someone else', () => {
    const r = resolve('mayor');
    expect(r.outcome).toBe('kill_succeeded');
    expect(r.deaths).toEqual([{ seatId: 'mayor', cause: 'demon_kill', sourceCharacterId: 'imp', sourceSeatId: 'imp' }]);
    expect(r.choices).toContainEqual({ kind: 'death_redirect' });
    expect(resolve('mayor', [poisoned('mayor')]).choices).not.toContainEqual({ kind: 'death_redirect' });
  });

  it('an unhealthy Imp kills nobody', () => {
    expect(resolve('empath', [poisoned('imp')])).toEqual({
      outcome: 'poisoned_no_effect', deaths: [], effects: [], roleChanges: [], revivals: [], choices: [], infoFor: [], abilityWorked: false, roleChangeCause: 'ability',
    });
  });

  it('choosing a player already dead does nothing', () => {
    expect(resolve('empath', [], dead(base, 'empath'))).toMatchObject({ outcome: 'recorded', deaths: [] });
  });
});

describe('death hooks', () => {
  const state: NightState = { night: 2, seats: base, effects: [] };
  const death = (seatId: string, cause: 'demon_kill' | 'execution' = 'demon_kill') =>
    ({ seatId, cause, sourceCharacterId: 'imp', sourceSeatId: 'imp' });

  it('the Soldier prevents only a Demon kill, and only while healthy', () => {
    const soldier = base.find(s => s.seatId === 'soldier')!;
    expect(moduleFor('soldier').preventsDeath!(death('soldier'), soldier, state)).toBe('prevented');
    expect(moduleFor('soldier').preventsDeath!(death('soldier', 'execution'), soldier, state)).toBeNull();
    expect(moduleFor('soldier').preventsDeath!(death('empath'), soldier, state)).toBeNull();
    expect(moduleFor('soldier').preventsDeath!(death('soldier'), soldier, { ...state, effects: [poisoned('soldier')] })).toBeNull();
  });

  it('the Mayor allows a redirect of a Demon kill on them, while healthy', () => {
    const mayor = base.find(s => s.seatId === 'mayor')!;
    expect(moduleFor('mayor').preventsDeath!(death('mayor'), mayor, state)).toBe('redirect_allowed');
    expect(moduleFor('mayor').preventsDeath!(death('mayor', 'execution'), mayor, state)).toBeNull();
    expect(moduleFor('mayor').preventsDeath!(death('mayor'), mayor, { ...state, effects: [poisoned('mayor')] })).toBeNull();
  });

  it('the Scarlet Woman takes over with 5 or more alive, if alive and healthy', () => {
    const sw = base.find(s => s.seatId === 'scarletwoman')!;
    const imp = base.find(s => s.seatId === 'imp')!;
    const hook = moduleFor('scarletwoman').onDemonDeath!;
    expect(hook(sw, 5, true, imp)).toEqual({ becomesCharacterId: 'imp' });
    expect(hook(sw, 4, true, imp)).toBeNull();
    expect(hook(sw, 5, false, imp)).toBeNull();
    expect(hook({ ...sw, aliveAtDusk: false }, 5, true, imp)).toBeNull();
  });
});

describe('deathBlockedBy', () => {
  it('names the character whose ability stops the death', () => {
    const state: NightState = { night: 2, seats: base, effects: [protectedBy('empath')] };
    const death = (seatId: string) => ({ seatId, cause: 'demon_kill' as const, sourceCharacterId: 'imp', sourceSeatId: 'imp' });
    expect(deathBlockedBy(death('empath'), state)).toBe('monk');
    expect(deathBlockedBy(death('soldier'), state)).toBe('soldier');
    expect(deathBlockedBy(death('mayor'), state)).toBeNull();
    expect(deathBlockedBy({ ...death('empath'), cause: 'execution' }, state)).toBeNull();
  });
});
