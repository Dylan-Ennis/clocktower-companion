import { storytellerPoison } from '@/lib/characters/abilities/effects';
import { onTheBlock, OUTCOMES, scarletWomanTakes, slayerShooter, slayerShot, suggestWin, virginTrigger, voteThreshold, type DaySeat } from '@/lib/rules/day';

const seat = (characterId: string, n: number, opts: Partial<DaySeat> = {}): DaySeat => ({
  seatId: characterId, seatNumber: n, characterId, alive: true, impaired: false, effects: [], ...opts,
});
/** The seat, poisoned today. */
const poison = (s: DaySeat): DaySeat => ({ ...s, impaired: true, effects: [storytellerPoison(s.seatId)] });
const TOWN = ['washerwoman', 'slayer', 'virgin', 'saint', 'mayor', 'recluse', 'spy', 'scarletwoman', 'imp'].map((c, i) => seat(c, i + 1));
const at = (id: string, seats = TOWN) => seats.find(s => s.seatId === id)!;
const kill = (ids: string[], seats = TOWN) => seats.map(s => (ids.includes(s.seatId) ? { ...s, alive: false } : s));

describe('voteThreshold', () => {
  it('is half the living players, rounded up', () => {
    expect(voteThreshold(5)).toBe(3);
    expect(voteThreshold(6)).toBe(3);
    expect(voteThreshold(7)).toBe(4);
  });
});

describe('onTheBlock (Review Focus 1)', () => {
  it('is the highest count that meets its threshold', () => {
    expect(onTheBlock([{ id: 'a', voteCount: 4, threshold: 4 }, { id: 'b', voteCount: 5, threshold: 4 }])).toBe('b');
  });
  it('is nobody below threshold', () => {
    expect(onTheBlock([{ id: 'a', voteCount: 3, threshold: 4 }])).toBeNull();
  });
  it('is nobody on a tie at the top', () => {
    expect(onTheBlock([{ id: 'a', voteCount: 5, threshold: 4 }, { id: 'b', voteCount: 5, threshold: 4 }])).toBeNull();
  });
  it('ignores ties below the top', () => {
    expect(onTheBlock([{ id: 'a', voteCount: 4, threshold: 4 }, { id: 'b', voteCount: 4, threshold: 4 }, { id: 'c', voteCount: 6, threshold: 4 }])).toBe('c');
  });
});

describe('slayerShot', () => {
  it('a healthy Slayer kills the Imp', () => {
    expect(slayerShot(at('slayer'), at('imp'), false)).toEqual({ hit: true, registrationPossible: false });
  });
  it('misses when poisoned, already used, the Drunk, or not the Slayer', () => {
    expect(slayerShot(poison(at('slayer')), at('imp'), false).hit).toBe(false);
    expect(slayerShot(at('slayer'), at('imp'), true).hit).toBe(false);
    expect(slayerShot(seat('drunk', 2), at('imp'), false).hit).toBe(false);
    expect(slayerShot(at('mayor'), at('imp'), false).hit).toBe(false);
  });
  it('flags a Recluse target', () => {
    expect(slayerShot(at('slayer'), at('recluse'), false)).toEqual({ hit: false, registrationPossible: true });
  });
  it('cannot hit a dead Demon, a dead shooter or a poisoned player registering as the Demon', () => {
    expect(slayerShot(at('slayer'), at('imp', kill(['imp'])), false).hit).toBe(false);
    expect(slayerShot(at('slayer', kill(['slayer'])), at('imp'), false).hit).toBe(false);
    expect(slayerShot(at('slayer'), poison(at('recluse')), false).registrationPossible).toBe(false);
    expect(slayerShot(at('slayer'), at('recluse', kill(['recluse'])), false).registrationPossible).toBe(false);
  });
});

describe('virginTrigger', () => {
  it('triggers on a Townsfolk nominator', () => {
    expect(virginTrigger(at('virgin'), at('washerwoman'), false)).toEqual({ triggers: true, registrationPossible: false });
  });
  it('does not trigger on an Outsider or Minion, when poisoned, or the second time', () => {
    expect(virginTrigger(at('virgin'), at('saint'), false).triggers).toBe(false);
    expect(virginTrigger(at('virgin'), at('scarletwoman'), false).triggers).toBe(false);
    expect(virginTrigger(poison(at('virgin')), at('washerwoman'), false).triggers).toBe(false);
    expect(virginTrigger(at('virgin'), at('washerwoman'), true).triggers).toBe(false);
  });
  it('flags a Spy nominator', () => {
    expect(virginTrigger(at('virgin'), at('spy'), false)).toEqual({ triggers: false, registrationPossible: true });
  });
  it('does not trigger on a dead holder or offer registration to a poisoned nominator', () => {
    expect(virginTrigger(at('virgin', kill(['virgin'])), at('washerwoman'), false).triggers).toBe(false);
    expect(virginTrigger(at('virgin'), poison(at('spy')), false).registrationPossible).toBe(false);
  });
});

describe('scarletWomanTakes', () => {
  it('takes over with 5 alive before the death', () => {
    expect(scarletWomanTakes(TOWN, 'imp', 5)).toBe('scarletwoman');
  });
  it('not with 4, not poisoned, not dead', () => {
    expect(scarletWomanTakes(TOWN, 'imp', 4)).toBeNull();
    expect(scarletWomanTakes(TOWN.map(s => (s.seatId === 'scarletwoman' ? poison(s) : s)), 'imp', 9)).toBeNull();
    expect(scarletWomanTakes(kill(['scarletwoman']), 'imp', 8)).toBeNull();
  });
});

describe('suggestWin', () => {
  const base = { isDay: true, demonDeathCause: null, lastDeathCause: null, saintExecutedToday: null, executedToday: false };
  it('good wins when no Demon is alive, with the reason from how it died', () => {
    expect(suggestWin({ ...base, seats: kill(['imp']), demonDeathCause: 'execution' }).win).toEqual({ team: 'good', reason: 'demon_executed' });
    expect(suggestWin({ ...base, seats: kill(['imp']), demonDeathCause: 'slayer_shot' }).win).toEqual({ team: 'good', reason: 'demon_killed_by_slayer' });
    expect(suggestWin({ ...base, seats: kill(['imp']), demonDeathCause: 'other' }).win).toEqual({ team: 'good', reason: 'other' });
  });
  it('no win while the Scarlet Woman carries on as the Imp', () => {
    const seats = kill(['imp']).map(s => (s.seatId === 'scarletwoman' ? { ...s, characterId: 'imp' } : s));
    expect(suggestWin({ ...base, seats, demonDeathCause: 'execution' }).win).toBeNull();
  });
  it('evil wins when a healthy Saint is executed', () => {
    expect(suggestWin({ ...base, seats: kill(['saint']), saintExecutedToday: { impaired: false }, executedToday: true }).win).toEqual({ team: 'evil', reason: 'saint_executed' });
    expect(suggestWin({ ...base, seats: kill(['saint']), saintExecutedToday: { impaired: true }, executedToday: true }).win).toBeNull();
  });
  it('evil wins with two alive', () => {
    const two = kill(['washerwoman', 'slayer', 'virgin', 'saint', 'mayor', 'recluse', 'spy']);
    expect(suggestWin({ ...base, seats: two }).win).toEqual({ team: 'evil', reason: 'final_two' });
  });
  it("says how it came down to two: the Demon's kill, an execution, or another way", () => {
    const two = kill(['washerwoman', 'slayer', 'virgin', 'saint', 'mayor', 'recluse', 'spy']);
    const reasonAfter = (lastDeathCause: string | null) => suggestWin({ ...base, seats: two, lastDeathCause }).win;
    expect(reasonAfter('demon_kill')).toEqual({ team: 'evil', reason: 'final_two_by_kill' });
    expect(reasonAfter('starpass_self_kill')).toEqual({ team: 'evil', reason: 'final_two_by_kill' });
    expect(reasonAfter('execution')).toEqual({ team: 'evil', reason: 'final_two_by_execution' });
    expect(reasonAfter('virgin_trigger')).toEqual({ team: 'evil', reason: 'final_two_by_execution' });
    expect(reasonAfter('other')).toEqual({ team: 'evil', reason: 'final_two' });
    expect(reasonAfter(null)).toEqual({ team: 'evil', reason: 'final_two' });
  });
  it('hints at the Mayor by day with 3 alive and no execution', () => {
    const three = kill(['washerwoman', 'slayer', 'virgin', 'saint', 'recluse', 'spy']);
    expect(suggestWin({ ...base, seats: three })).toEqual({ win: null, mayorHint: true });
    expect(suggestWin({ ...base, seats: [...three, seat('traveller', 10)] })).toEqual({ win: null, mayorHint: false });
    expect(suggestWin({ ...base, seats: three, executedToday: true }).mayorHint).toBe(false);
    expect(suggestWin({ ...base, seats: three, isDay: false }).mayorHint).toBe(false);
  });
});

describe('suggestWin during a Mastermind extension', () => {
  const seats = [seat('gossip', 1), seat('mastermind', 2), seat('po', 3, { alive: false })];
  const base = { seats, isDay: true, demonDeathCause: 'execution', lastDeathCause: 'execution', saintExecutedToday: null, executedToday: false };

  it.each(['D1', 'N2'])('suggests no winner on %s even with two players alive', phase => {
    expect(suggestWin({
      ...base, phase, isDay: phase === 'D1', executedToday: phase === 'D1',
      extraDay: { phase: 'D2', executedAlignment: null },
    })).toEqual({ win: null, mayorHint: false });
  });

  it.each([
    { alignment: 'good', team: 'evil', reason: 'mastermind_good_executed' },
    { alignment: 'evil', team: 'good', reason: 'mastermind_evil_executed' },
    { alignment: null, team: 'good', reason: 'mastermind_no_execution' },
  ] as const)('on the last day suggests $reason when the executed alignment is $alignment', ({ alignment, team, reason }) => {
    expect(suggestWin({
      ...base, phase: 'D2', executedToday: alignment !== null,
      extraDay: { phase: 'D2', executedAlignment: alignment },
    })).toEqual({ win: { team, reason }, mayorHint: false });
    expect(OUTCOMES).toContainEqual({ team, reason });
  });
});

describe('slayerShooter', () => {
  const seat = (id: string, characterId: string, isAlive = true, drunkShownCharacterId: string | null = null) =>
    ({ id, characterId, isAlive, drunkShownCharacterId });
  it('is the living Slayer whose shot is unused', () => {
    expect(slayerShooter([seat('a', 'chef'), seat('b', 'slayer')], [])).toBe('b');
  });
  it('is the Drunk who thinks they are the Slayer', () => {
    expect(slayerShooter([seat('a', 'chef'), seat('d', 'drunk', true, 'slayer')], [])).toBe('d');
  });
  it('is nobody without a Slayer, once the shot is used, or once the Slayer is dead', () => {
    expect(slayerShooter([seat('a', 'chef'), seat('d', 'drunk', true, 'monk')], [])).toBeNull();
    expect(slayerShooter([seat('b', 'slayer')], ['b'])).toBeNull();
    expect(slayerShooter([seat('b', 'slayer', false)], [])).toBeNull();
  });
});
