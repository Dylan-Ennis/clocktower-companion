import { starpassCandidate, suggestKill } from '@/lib/rules/kill';
import { nightFacts, type FactAction, type FactSeat } from '@/lib/rules/nightFacts';

const seat = (characterId: string, n: number, opts: Partial<FactSeat> = {}): FactSeat => ({
  seatId: characterId, seatNumber: n, characterId, actingAs: characterId, aliveAtDusk: true, ...opts,
});
const base: FactSeat[] = [
  seat('poisoner', 1), seat('monk', 2), seat('imp', 3), seat('soldier', 4), seat('mayor', 5),
  seat('empath', 6), seat('scarletwoman', 7),
];
const act = (seatId: string, ...targetSeatIds: string[]): FactAction => ({ seatId, actingAs: seatId, targetSeatIds });
const kill = (target: string, actions: FactAction[] = [], seats = base, overrides: Record<string, boolean | null> = {}) =>
  suggestKill('imp', target, seats, nightFacts(seats, [...actions, act('imp', target)], overrides));

describe('suggestKill', () => {
  it('a poisoned Imp kills nobody', () => {
    expect(kill('empath', [act('poisoner', 'imp')])).toEqual({ outcome: 'poisoned_no_effect', diedSeatId: null, newImpSeatId: null, mayorTargeted: false });
  });

  it('an Imp choosing themself dies and passes to the Scarlet Woman', () => {
    expect(kill('imp')).toEqual({ outcome: 'kill_succeeded', diedSeatId: 'imp', newImpSeatId: 'scarletwoman', mayorTargeted: false });
  });

  it('an Imp protected by the Monk survives choosing themself', () => {
    expect(kill('imp', [act('monk', 'imp')]).outcome).toBe('blocked_by_monk');
  });

  it('choosing a player already dead does nothing', () => {
    const seats = base.map(s => (s.seatId === 'empath' ? { ...s, aliveAtDusk: false } : s));
    expect(kill('empath', [], seats)).toEqual({ outcome: 'recorded', diedSeatId: null, newImpSeatId: null, mayorTargeted: false });
  });

  it('the Monk’s protection blocks the kill', () => {
    expect(kill('empath', [act('monk', 'empath')]).outcome).toBe('blocked_by_monk');
  });

  it('a protected target still dies when the Monk is poisoned', () => {
    expect(kill('empath', [act('poisoner', 'monk'), act('monk', 'empath')])).toMatchObject({ outcome: 'kill_succeeded', diedSeatId: 'empath' });
  });

  it('the Soldier survives, unless poisoned', () => {
    expect(kill('soldier').outcome).toBe('blocked_by_soldier');
    expect(kill('soldier', [act('poisoner', 'soldier')])).toMatchObject({ outcome: 'kill_succeeded', diedSeatId: 'soldier' });
  });

  it('the Drunk who thinks they are the Soldier dies', () => {
    const seats = base.map(s => (s.seatId === 'soldier' ? { ...s, characterId: 'drunk' } : s));
    expect(kill('soldier', [], seats)).toMatchObject({ outcome: 'kill_succeeded', diedSeatId: 'soldier' });
  });

  it('flags a working Mayor as a possible redirect', () => {
    expect(kill('mayor')).toEqual({ outcome: 'kill_succeeded', diedSeatId: 'mayor', newImpSeatId: null, mayorTargeted: true });
    expect(kill('mayor', [act('poisoner', 'mayor')]).mayorTargeted).toBe(false);
  });

  it('otherwise the target dies', () => {
    expect(kill('empath')).toEqual({ outcome: 'kill_succeeded', diedSeatId: 'empath', newImpSeatId: null, mayorTargeted: false });
  });
});

describe('starpassCandidate', () => {
  it('picks the Scarlet Woman with 5 or more alive', () => {
    const five = base.map(s => (['soldier', 'mayor'].includes(s.seatId) ? { ...s, aliveAtDusk: false } : s));
    expect(starpassCandidate(five, 'imp')).toBe('scarletwoman');
  });

  it('with 4 alive, picks the first living Minion by seat number', () => {
    const four = base.map(s => (['soldier', 'mayor', 'empath'].includes(s.seatId) ? { ...s, aliveAtDusk: false } : s));
    expect(starpassCandidate(four, 'imp')).toBe('poisoner');
  });

  it('skips a poisoned Scarlet Woman, whose ability does not work', () => {
    const seats = base.map(s => (['soldier', 'mayor'].includes(s.seatId) ? { ...s, aliveAtDusk: false } : s));
    const facts = nightFacts(seats, [act('poisoner', 'scarletwoman')], {});
    expect(starpassCandidate(seats, 'imp', facts.worked)).toBe('poisoner');
    expect(suggestKill('imp', 'imp', seats, nightFacts(seats, [act('poisoner', 'scarletwoman'), act('imp', 'imp')], {})).newImpSeatId).toBe('poisoner');
  });

  it('returns null when no Minion is alive', () => {
    const none = base.map(s => (['poisoner', 'scarletwoman'].includes(s.seatId) ? { ...s, aliveAtDusk: false } : s));
    expect(starpassCandidate(none, 'imp')).toBeNull();
  });
});
