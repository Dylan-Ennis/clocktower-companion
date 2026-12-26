import { checkInfo, infoKindFor, renderInfo, resolveRaven, samePreset, suggestInfo, validDraft, type InfoContext, type InfoSeat } from '@/lib/rules/info';

// A circle of 9. Seat ids are s1..s9, names P1..P9. Evil: the Imp (2), Poisoner (6), Spy (9).
const CHARS = ['washerwoman', 'imp', 'empath', 'recluse', 'chef', 'poisoner', 'fortuneteller', 'drunk', 'spy'];
const seats = (chars: string[] = CHARS, dead: number[] = []): InfoSeat[] =>
  chars.map((characterId, i) => ({
    seatId: `s${i + 1}`, seatNumber: i + 1, name: `P${i + 1}`, characterId, aliveNow: !dead.includes(i + 1),
    drunkShownCharacterId: characterId === 'drunk' ? 'librarian' : null,
  }));
const ctx = (receiver: number, over: Partial<InfoContext> = {}): InfoContext => ({
  seats: seats(), receiverSeatId: `s${receiver}`, redHerringSeatId: null, picks: [], executedSeatId: null,
  poisonedSeatIds: [], bluffs: ['monk', 'mayor', 'soldier'],
  night: 1, seed: 'game:N1', wokeTonightSeatIds: [], effects: [], ...over,
});
const swap = (changes: Record<number, string>) => CHARS.map((c, i) => changes[i + 1] ?? c);

describe('infoKindFor', () => {
  it('maps info characters and nothing else', () => {
    expect(infoKindFor('washerwoman')).toBe('washerwoman');
    expect(infoKindFor('spy')).toBe('spy');
    expect(infoKindFor('ravenkeeper')).toBe('ravenkeeper');
    expect(infoKindFor('monk')).toBeNull();
    expect(infoKindFor('imp')).toBeNull();
  });
});

describe('Washerwoman / Librarian / Investigator', () => {
  it('suggests a real Townsfolk with a neighbour, and it is true', () => {
    const c = ctx(1);
    const d = suggestInfo('washerwoman', c)!;
    expect(d).toEqual({ type: 'two_players_one_character', playerSeatIds: ['s3', 's4'], characterId: 'empath' });
    expect(checkInfo('washerwoman', d, c)).toEqual({ truth: 'true', involvesRegistration: true });
    expect(renderInfo('washerwoman', d, c)).toBe('One of P3 or P4 is the Empath.');
  });

  it('marks a wrong character false', () => {
    const c = ctx(1);
    expect(checkInfo('washerwoman', { type: 'two_players_one_character', playerSeatIds: ['s3', 's5'], characterId: 'monk' }, c).truth).toBe('false');
  });

  it('the Investigator sees a Minion', () => {
    const c = ctx(3);
    const d = suggestInfo('investigator', c)!;
    expect(d).toEqual({ type: 'two_players_one_character', playerSeatIds: ['s6', 's7'], characterId: 'poisoner' });
    expect(checkInfo('investigator', d, c)).toEqual({ truth: 'true', involvesRegistration: false });
  });

  it('the Librarian can be shown the Drunk', () => {
    const c = ctx(5, { seats: seats(swap({ 4: 'soldier' })) });
    expect(suggestInfo('librarian', c)).toEqual({ type: 'two_players_one_character', playerSeatIds: ['s8', 's9'], characterId: 'drunk' });
  });

  it('the Librarian learns 0 when no Outsider is in play', () => {
    const c = ctx(5, { seats: seats(swap({ 4: 'soldier', 8: 'mayor' })) });
    const d = suggestInfo('librarian', c)!;
    expect(d).toEqual({ type: 'number', number: 0 });
    expect(checkInfo('librarian', d, c).truth).toBe('true');
    expect(renderInfo('librarian', d, c)).toBe('There are no Outsiders in play.');
    expect(checkInfo('librarian', d, ctx(5)).truth).toBe('false');
  });
});

describe('Chef (Review Focus 4)', () => {
  it('counts no pairs when evil players sit apart', () => {
    const c = ctx(5);
    expect(suggestInfo('chef', c)).toEqual({ type: 'number', number: 0 });
    expect(renderInfo('chef', { type: 'number', number: 0 }, c)).toBe('There are 0 pairs of evil players sitting next to each other.');
  });

  it('counts the pair that wraps from the last seat to seat 1, and dead pairs', () => {
    const c = ctx(5, { seats: seats(swap({ 1: 'baron' }), [2]) });
    expect(suggestInfo('chef', c)).toEqual({ type: 'number', number: 2 });
    expect(renderInfo('chef', { type: 'number', number: 1 }, c)).toBe('There is 1 pair of evil players sitting next to each other.');
  });
});

describe('Empath (Review Focus 4)', () => {
  it('reads the nearest living neighbours', () => {
    const c = ctx(3);
    expect(suggestInfo('empath', c)).toEqual({ type: 'number', number: 1 });
    expect(checkInfo('empath', { type: 'number', number: 1 }, c)).toEqual({ truth: 'true', involvesRegistration: true });
    expect(renderInfo('empath', { type: 'number', number: 1 }, c)).toBe('1 of your living neighbours is evil.');
    expect(renderInfo('empath', { type: 'number', number: 2 }, c)).toBe('2 of your living neighbours are evil.');
  });

  it('skips a dead neighbour', () => {
    expect(suggestInfo('empath', ctx(3, { seats: seats(CHARS, [2]) }))).toEqual({ type: 'number', number: 0 });
  });

  it('wraps around the circle', () => {
    expect(suggestInfo('empath', ctx(1))).toEqual({ type: 'number', number: 2 });
  });
});

describe('Fortune Teller (Review Focus 5)', () => {
  it('needs two picks', () => {
    expect(suggestInfo('fortuneteller', ctx(7))).toBeNull();
  });
  it('says yes for the Demon', () => {
    const c = ctx(7, { picks: ['s2', 's3'] });
    expect(suggestInfo('fortuneteller', c)).toEqual({ type: 'number', number: 1 });
    expect(renderInfo('fortuneteller', { type: 'number', number: 1 }, c)).toBe('Yes: at least one registers as a Demon.');
  });
  it('says yes for the red herring', () => {
    expect(suggestInfo('fortuneteller', ctx(7, { picks: ['s5', 's3'], redHerringSeatId: 's5' }))).toEqual({ type: 'number', number: 1 });
  });
  it('gives the same positive reading for the red herring alone or alongside the Demon', () => {
    for (const other of ['s3', 's2']) {
      const c = ctx(7, { picks: ['s5', other], redHerringSeatId: 's5' });
      const answer = suggestInfo('fortuneteller', c)!;
      expect(renderInfo('fortuneteller', answer, c)).toBe('Yes: at least one registers as a Demon.');
    }
  });
  it('does not let a Spy register as a Demon or a Recluse cancel a direct Yes', () => {
    const yes = { type: 'number' as const, number: 1 };
    const no = { type: 'number' as const, number: 0 };
    expect(checkInfo('fortuneteller', yes, ctx(7, { picks: ['s9', 's3'] }))).toEqual({ truth: 'false', involvesRegistration: false });
    expect(checkInfo('fortuneteller', no, ctx(7, { picks: ['s2', 's4'] }))).toEqual({ truth: 'false', involvesRegistration: false });
    expect(checkInfo('fortuneteller', no, ctx(7, { picks: ['s4', 's5'], redHerringSeatId: 's5' }))).toEqual({ truth: 'false', involvesRegistration: false });
    expect(checkInfo('fortuneteller', yes, ctx(7, { picks: ['s4', 's5'], poisonedSeatIds: ['s4'] }))).toEqual({ truth: 'false', involvesRegistration: false });
  });
  it('says no otherwise, and flags a Recluse', () => {
    const c = ctx(7, { picks: ['s4', 's5'] });
    expect(suggestInfo('fortuneteller', c)).toEqual({ type: 'number', number: 0 });
    expect(checkInfo('fortuneteller', { type: 'number', number: 0 }, c)).toEqual({ truth: 'true', involvesRegistration: true });
    expect(renderInfo('fortuneteller', { type: 'number', number: 0 }, c)).toBe('No: neither registers as a Demon.');
  });
});

describe('Undertaker and Ravenkeeper', () => {
  it('only offers a false character registration on the right team, including for dead players', () => {
    const dead = seats(CHARS, [4, 9]);
    const read = (id: string, role: string) => checkInfo('undertaker', { type: 'character', characterId: role }, ctx(3, { seats: dead, executedSeatId: id }));
    expect(read('s9', 'drunk').involvesRegistration).toBe(true);
    expect(read('s9', 'imp').involvesRegistration).toBe(false);
    expect(read('s4', 'imp').involvesRegistration).toBe(true);
    expect(read('s4', 'chef').involvesRegistration).toBe(false);
  });

  it('the Undertaker learns the executed player’s character', () => {
    expect(suggestInfo('undertaker', ctx(3))).toBeNull();
    const c = ctx(3, { executedSeatId: 's6' });
    const d = suggestInfo('undertaker', c)!;
    expect(d).toEqual({ type: 'character', characterId: 'poisoner', playerSeatId: 's6' });
    expect(renderInfo('undertaker', d, c)).toBe('The player executed today was the Poisoner.');
    expect(checkInfo('undertaker', { type: 'character', characterId: 'imp', playerSeatId: 's6' }, c).truth).toBe('false');
  });

  it('the Ravenkeeper learns the picked player’s character', () => {
    const c = ctx(3, { picks: ['s2'] });
    const d = suggestInfo('ravenkeeper', c)!;
    expect(d).toEqual({ type: 'character', characterId: 'imp', playerSeatId: 's2' });
    expect(renderInfo('ravenkeeper', d, c)).toBe('P2 is the Imp.');
    expect(checkInfo('ravenkeeper', d, c)).toEqual({ truth: 'true', involvesRegistration: false });
  });
});

describe('team info and the grimoire', () => {
  it('tells a Minion their Demon and fellow Minions', () => {
    expect(renderInfo('minion_info', { type: 'minion_info' }, ctx(6))).toBe('Your Demon is P2. Your fellow Minions: P9.');
  });
  it('tells the Demon their Minions and bluffs', () => {
    expect(renderInfo('demon_info', { type: 'demon_info' }, ctx(2))).toBe('Your Minions: P6, P9. Three characters not in play: Monk, Mayor, Soldier.');
  });
  it('shows the Spy the grimoire', () => {
    const c = ctx(9, { seats: seats(CHARS, [3]), poisonedSeatIds: ['s5'] });
    expect(suggestInfo('spy', c)).toEqual({ type: 'grimoire' });
    expect(checkInfo('spy', { type: 'grimoire' }, c).truth).toBe('n_a');
    const lines = renderInfo('spy', { type: 'grimoire' }, c).split('\n');
    expect(lines).toHaveLength(9);
    expect(lines[0]).toBe('1. P1: Washerwoman');
    expect(lines[2]).toBe('3. P3: Empath · dead');
    expect(lines[4]).toBe('5. P5: Chef · poisoned');
    expect(lines[7]).toBe('8. P8: Drunk (thinks Librarian)');
  });
});

describe('validDraft', () => {
  const c = ctx(1);
  it('accepts a sensible draft', () => {
    expect(validDraft('washerwoman', { type: 'two_players_one_character', playerSeatIds: ['s3', 's4'], characterId: 'chef' }, c)).toBe(true);
    expect(validDraft('empath', { type: 'number', number: 2 }, c)).toBe(true);
    expect(validDraft('fortuneteller', { type: 'number', number: 1 }, c)).toBe(true);
    expect(validDraft('undertaker', { type: 'character', characterId: 'imp' }, c)).toBe(true);
    expect(validDraft('spy', { type: 'grimoire' }, c)).toBe(true);
  });
  it('rejects the wrong shape, team, seats or numbers', () => {
    expect(validDraft('washerwoman', { type: 'number', number: 1 }, c)).toBe(false);
    expect(validDraft('washerwoman', { type: 'two_players_one_character', playerSeatIds: ['s3', 's3'], characterId: 'chef' }, c)).toBe(false);
    expect(validDraft('washerwoman', { type: 'two_players_one_character', playerSeatIds: ['s3', 'zz'], characterId: 'chef' }, c)).toBe(false);
    expect(validDraft('washerwoman', { type: 'two_players_one_character', playerSeatIds: ['s3', 's4'], characterId: 'imp' }, c)).toBe(false);
    expect(validDraft('librarian', { type: 'number', number: 1 }, c)).toBe(false);
    expect(validDraft('empath', { type: 'number', number: 3 }, c)).toBe(false);
    expect(validDraft('fortuneteller', { type: 'number', number: 2 }, c)).toBe(false);
    expect(validDraft('chef', { type: 'number', number: 1.5 }, c)).toBe(false);
    expect(validDraft('undertaker', { type: 'character', characterId: 'nobody' }, c)).toBe(false);
  });
});

describe('samePreset', () => {
  it('ignores key order, as the database reorders keys', () => {
    expect(samePreset({ default: 'imp', bySeat: { b: 'spy', a: 'monk' } }, { bySeat: { a: 'monk', b: 'spy' }, default: 'imp' } as never)).toBe(true);
    expect(samePreset({ default: 'imp', bySeat: { a: 'monk' } }, { default: 'imp', bySeat: { a: 'spy' } })).toBe(false);
    expect(samePreset(null, { default: 'correct', bySeat: {} })).toBe(false);
  });
});

describe('resolveRaven (Review Focus 2)', () => {
  const all = seats();
  it('shows the truth by default', () => {
    expect(resolveRaven(null, 's2', all)).toBe('imp');
    expect(resolveRaven({ default: 'correct', bySeat: {} }, 's5', all)).toBe('chef');
  });
  it('uses the per-seat entries first, then the main fake', () => {
    const preset = { default: 'imp', bySeat: { s9: 'spy', s2: 'monk' } };
    expect(resolveRaven(preset, 's9', all)).toBe('spy');
    expect(resolveRaven(preset, 's2', all)).toBe('monk');
    expect(resolveRaven(preset, 's5', all)).toBe('imp');
  });
});
