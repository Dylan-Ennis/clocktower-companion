import { validateSetup, type SetupInput } from '@/lib/rules/validateSetup';

// 7 players: 5 townsfolk, 0 outsiders, 1 minion, 1 demon
const valid = (): SetupInput => ({
  assignments: [
    { seatId: 's1', characterId: 'washerwoman' }, { seatId: 's2', characterId: 'empath' },
    { seatId: 's3', characterId: 'fortuneteller' }, { seatId: 's4', characterId: 'monk' },
    { seatId: 's5', characterId: 'slayer' }, { seatId: 's6', characterId: 'poisoner' }, { seatId: 's7', characterId: 'imp' },
  ],
  drunkShownCharacterId: null,
  bluffs: ['chef', 'mayor', 'soldier'],
  redHerringSeatId: 's1',
});
const v = (input: SetupInput, n = 7) => validateSetup('trouble-brewing', n, input);
const swap = (input: SetupInput, seatId: string, characterId: string): SetupInput =>
  ({ ...input, assignments: input.assignments.map(a => (a.seatId === seatId ? { ...a, characterId } : a)) });

describe('validateSetup', () => {
  it('accepts a valid 7-player setup', () => {
    expect(v(valid())).toEqual([]);
  });
  it('every seat needs one character', () => {
    expect(v({ ...valid(), assignments: valid().assignments.slice(0, 6) })).toContain('Every seat needs exactly one character');
  });
  it('no duplicates', () => {
    expect(v(swap(valid(), 's2', 'washerwoman'))).toContain('Washerwoman is assigned twice');
  });
  it('team counts must match', () => {
    expect(v(swap(valid(), 's5', 'saint'))).toContain('Expected 5 Townsfolk, 0 Outsiders, 1 Minions, 1 Demon');
  });
  it('uses Baron counts when the Baron is in play', () => {
    const baron = swap(swap(swap(valid(), 's6', 'baron'), 's4', 'saint'), 's5', 'recluse');
    expect(v(baron)).toEqual([]);
  });
  it('the Drunk needs a shown Townsfolk', () => {
    const drunk = swap(swap(swap(valid(), 's6', 'baron'), 's4', 'saint'), 's5', 'drunk');
    expect(v(drunk)).toContain('The Drunk needs a shown Townsfolk');
    expect(v({ ...drunk, drunkShownCharacterId: 'mayor' })).toEqual([]);
  });
  it('the Drunk must be shown a Townsfolk not in play', () => {
    const drunk = swap(swap(swap(valid(), 's6', 'baron'), 's4', 'saint'), 's5', 'drunk');
    expect(v({ ...drunk, drunkShownCharacterId: 'empath' })).toContain('The Drunk must be shown a Townsfolk that is not in play');
    expect(v({ ...drunk, drunkShownCharacterId: 'imp' })).toContain('The Drunk must be shown a Townsfolk that is not in play');
  });
  it('7+ players need 3 different bluffs', () => {
    expect(v({ ...valid(), bluffs: ['chef', 'chef', 'mayor'] })).toContain('Pick 3 different Demon bluffs');
    expect(v({ ...valid(), bluffs: [] })).toContain('Pick 3 different Demon bluffs');
  });
  it('bluffs must be good and not in play', () => {
    expect(v({ ...valid(), bluffs: ['chef', 'mayor', 'empath'] })).toContain('Demon bluffs must be good characters not in play');
    expect(v({ ...valid(), bluffs: ['chef', 'mayor', 'spy'] })).toContain('Demon bluffs must be good characters not in play');
  });
  it('bluffs are optional under 7 players', () => {
    const five: SetupInput = {
      assignments: [{ seatId: 'a', characterId: 'chef' }, { seatId: 'b', characterId: 'empath' },
        { seatId: 'c', characterId: 'monk' }, { seatId: 'd', characterId: 'poisoner' }, { seatId: 'e', characterId: 'imp' }],
      drunkShownCharacterId: null, bluffs: [], redHerringSeatId: null,
    };
    expect(v(five, 5)).toEqual([]);
  });
  it('the Fortune Teller needs a good red herring', () => {
    expect(v({ ...valid(), redHerringSeatId: null })).toContain('The Fortune Teller needs a red herring');
    expect(v({ ...valid(), redHerringSeatId: 's7' })).toContain('The red herring must be a good player');
  });
});

describe('small games: 3 or 4 players (Plan 10)', () => {
  const three = (a: string, b: string, c: string): SetupInput => ({
    assignments: [{ seatId: 's1', characterId: a }, { seatId: 's2', characterId: b }, { seatId: 's3', characterId: c }],
    drunkShownCharacterId: null, bluffs: [], redHerringSeatId: null,
  });
  it('only asks for exactly one Demon: any mix of the rest is the Storyteller’s call', () => {
    expect(v(three('chef', 'empath', 'imp'), 3)).toEqual([]);
    expect(v(three('chef', 'poisoner', 'imp'), 3)).toEqual([]);
    expect(v({ ...three('chef', 'empath', 'imp'), assignments: [...three('chef', 'empath', 'imp').assignments, { seatId: 's4', characterId: 'saint' }] }, 4)).toEqual([]);
  });
  it('refuses a game with no Demon', () => {
    expect(v(three('chef', 'empath', 'monk'), 3)).toEqual(['A game needs exactly 1 Demon']);
  });
  it('keeps every other check', () => {
    expect(v(three('chef', 'chef', 'imp'), 3)).toContain('Chef is assigned twice');
    expect(v({ ...three('chef', 'empath', 'imp'), assignments: three('chef', 'empath', 'imp').assignments.slice(0, 2) }, 3)).toContain('Every seat needs exactly one character');
    expect(v(three('fortuneteller', 'empath', 'imp'), 3)).toContain('The Fortune Teller needs a red herring');
  });
  it('from 5 players up the team counts are still checked', () => {
    const five: SetupInput = {
      assignments: ['chef', 'empath', 'monk', 'slayer', 'imp'].map((characterId, i) => ({ seatId: `s${i + 1}`, characterId })),
      drunkShownCharacterId: null, bluffs: [], redHerringSeatId: null,
    };
    expect(v(five, 5)).toContain('Expected 3 Townsfolk, 0 Outsiders, 1 Minions, 1 Demon');
  });
});
