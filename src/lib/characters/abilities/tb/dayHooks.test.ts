import { describe, it, expect } from 'vitest';
import '../registry'; // installs the lookups isHealthy and the registration helpers read
import { moduleFor } from '../registry';
import type { SeatState } from '../types';

const seat = (characterId: string, n: number, opts: Partial<SeatState> = {}): SeatState => ({
  seatId: characterId, seatNumber: n, characterId, shownCharacterId: null,
  alignment: ['poisoner', 'scarletwoman', 'baron', 'spy', 'imp'].includes(characterId) ? 'evil' : 'good',
  aliveAtDusk: true, alive: true, ...opts,
});

describe('slayer.dayShot', () => {
  const shot = moduleFor('slayer').dayShot!;
  const slayer = seat('slayer', 1);
  it('hits the Demon when healthy and unused', () => {
    expect(shot(slayer, seat('imp', 2), true, false)).toEqual({ hit: true, registrationPossible: false });
  });
  it('misses when poisoned or used, and misses anyone but the Demon', () => {
    expect(shot(slayer, seat('imp', 2), false, false).hit).toBe(false);
    expect(shot(slayer, seat('imp', 2), true, true).hit).toBe(false);
    expect(shot(slayer, seat('baron', 2), true, false).hit).toBe(false);
  });
  it('flags a target that may register as a Demon (the Recluse), but not one that registers as good (the Spy)', () => {
    expect(shot(slayer, seat('recluse', 2), true, false)).toEqual({ hit: false, registrationPossible: true });
    expect(shot(slayer, seat('spy', 2), true, false).registrationPossible).toBe(false);
    expect(shot(slayer, seat('recluse', 2), false, false).registrationPossible).toBe(false);
  });
});

describe('virgin.onNominated', () => {
  const nominated = moduleFor('virgin').onNominated!;
  const virgin = seat('virgin', 1);
  it('executes a Townsfolk nominator the first time', () => {
    expect(nominated(virgin, seat('chef', 2), true, false)).toEqual({ nominatorExecuted: true, registrationPossible: false });
    expect(nominated(virgin, seat('saint', 2), true, false)).toEqual({ nominatorExecuted: false, registrationPossible: false });
  });
  it('flags a nominator that may register as a Townsfolk (the Spy)', () => {
    expect(nominated(virgin, seat('spy', 2), true, false)).toEqual({ nominatorExecuted: false, registrationPossible: true });
  });
  it('does nothing when unhealthy or nominated before', () => {
    expect(nominated(virgin, seat('chef', 2), false, false)).toBeNull();
    expect(nominated(virgin, seat('chef', 2), true, true)).toBeNull();
  });
});

describe('scarletwoman.onDemonDeath', () => {
  it('becomes whichever Demon died', () => {
    const hook = moduleFor('scarletwoman').onDemonDeath!;
    const sw = seat('scarletwoman', 1);
    expect(hook(sw, 5, true, seat('imp', 2))).toEqual({ becomesCharacterId: 'imp' });
    expect(hook(sw, 5, true, seat('some-other-demon', 2))).toEqual({ becomesCharacterId: 'some-other-demon' });
    expect(hook(sw, 4, true, seat('imp', 2))).toBeNull();
  });
});

describe('win flags', () => {
  it('the Saint loses if executed; the Mayor can win with three alive', () => {
    expect(moduleFor('saint').loseIfExecuted).toBe(true);
    expect(moduleFor('mayor').finalThreeWin).toBe(true);
    expect(moduleFor('chef').loseIfExecuted).toBeFalsy();
    expect(moduleFor('chef').finalThreeWin).toBeFalsy();
  });
});
