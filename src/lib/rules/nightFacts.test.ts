import { nightFacts, type FactAction, type FactSeat } from '@/lib/rules/nightFacts';

// Seat ids are the character they hold, to keep the tests readable.
const seat = (characterId: string, n: number, opts: Partial<FactSeat> = {}): FactSeat => ({
  seatId: characterId, seatNumber: n, characterId, actingAs: characterId, aliveAtDusk: true, ...opts,
});
const seats: FactSeat[] = [
  seat('poisoner', 1), seat('monk', 2), seat('imp', 3), seat('butler', 4), seat('soldier', 5), seat('empath', 6),
];
const act = (seatId: string, ...targetSeatIds: string[]): FactAction => ({ seatId, actingAs: seatId, targetSeatIds });

describe('nightFacts', () => {
  it('poisons the Poisoner’s target', () => {
    const f = nightFacts(seats, [act('poisoner', 'empath')], {});
    expect(f.poisonedBy).toEqual({ empath: 'poisoner' });
    expect(f.poisonerSeatId).toBe('poisoner');
    expect(f.worked.empath).toBe(false);
    expect(f.worked.monk).toBe(true);
  });

  it('lets the Storyteller poison another seat', () => {
    const f = nightFacts(seats, [act('poisoner', 'empath')], { soldier: true });
    expect(f.poisonedBy).toEqual({ empath: 'poisoner', soldier: 'storyteller' });
  });

  it('lets the Storyteller clear the Poisoner’s target', () => {
    const f = nightFacts(seats, [act('poisoner', 'empath')], { empath: false });
    expect(f.poisonedBy).toEqual({});
    expect(f.worked.empath).toBe(true);
  });

  it('keeps the Poisoner as the source when the ST also marks the target', () => {
    expect(nightFacts(seats, [act('poisoner', 'empath')], { empath: true }).poisonedBy).toEqual({ empath: 'poisoner' });
  });

  it('a Poisoner poisoned by the ST poisons nobody', () => {
    const f = nightFacts(seats, [act('poisoner', 'empath')], { poisoner: true });
    expect(f.poisonedBy).toEqual({ poisoner: 'storyteller' });
  });

  it('protects the Monk’s target', () => {
    expect(nightFacts(seats, [act('monk', 'empath')], {}).protectedSeatId).toBe('empath');
  });

  it('a poisoned Monk protects nobody', () => {
    const f = nightFacts(seats, [act('poisoner', 'monk'), act('monk', 'empath')], {});
    expect(f.protectedSeatId).toBeNull();
  });

  it('the Drunk acting as the Monk protects nobody and never works', () => {
    const withDrunk = [...seats.filter(s => s.seatId !== 'monk'), seat('drunk', 2, { actingAs: 'monk' })];
    const f = nightFacts(withDrunk, [{ seatId: 'drunk', actingAs: 'monk', targetSeatIds: ['empath'] }], {});
    expect(f.worked.drunk).toBe(false);
    expect(f.protectedSeatId).toBeNull();
  });

  it('sets the Butler’s master only when the Butler works', () => {
    expect(nightFacts(seats, [act('butler', 'empath')], {}).masterSeatId).toBe('empath');
    expect(nightFacts(seats, [act('poisoner', 'butler'), act('butler', 'empath')], {}).masterSeatId).toBeNull();
  });
});
