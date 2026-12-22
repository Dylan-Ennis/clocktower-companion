import { buildNightChecklist, type ChecklistStep, type NightContext, type NightSeat } from '@/lib/rules/nightChecklist';

const s = (seatId: string, characterId: string, o: Partial<NightSeat> = {}): NightSeat =>
  ({ seatId, characterId, drunkShownCharacterId: null, aliveAtDusk: true, ...o });
const base = [s('s1', 'poisoner'), s('s2', 'washerwoman'), s('s3', 'drunk', { drunkShownCharacterId: 'librarian' }),
  s('s4', 'chef'), s('s5', 'empath'), s('s6', 'imp'), s('s7', 'ravenkeeper'), s('s8', 'monk')];
const ctx = (o: Partial<NightContext> = {}): NightContext => ({ scriptId: 'trouble-brewing', night: 1, playerCount: 8,
  seats: base, executedToday: false, becameDemonTodaySeatId: null, ...o });
const ids = (steps: ChecklistStep[]) => steps.map(x => (x.kind === 'character' ? `${x.seatId}:${x.actingAs}` : x.kind));
const find = (steps: ChecklistStep[], pred: (x: Extract<ChecklistStep, { kind: 'character' }>) => boolean) =>
  steps.find(x => x.kind === 'character' && pred(x)) as Extract<ChecklistStep, { kind: 'character' }>;

describe('buildNightChecklist', () => {
  it('first night, 8 players', () => {
    expect(ids(buildNightChecklist(ctx()))).toEqual(['dusk', 'minion_info', 'demon_info', 's1:poisoner',
      's2:washerwoman', 's3:librarian', 's4:chef', 's5:empath', 'dawn']);
    expect(find(buildNightChecklist(ctx()), x => x.seatId === 's3'))
      .toMatchObject({ characterId: 'drunk', actingAs: 'librarian', isDrunk: true });
  });
  it('other night, no execution', () => {
    const steps = buildNightChecklist(ctx({ night: 2 }));
    expect(ids(steps)).toEqual(['dusk', 's1:poisoner', 's8:monk', 's6:imp', 's7:ravenkeeper', 's5:empath', 'dawn']);
    expect(find(steps, x => x.actingAs === 'ravenkeeper').trigger).toBe('died_tonight');
  });
  it('undertaker wakes only after someone dies by execution', () => {
    const seats = [...base, s('s9', 'undertaker')];
    expect(ids(buildNightChecklist(ctx({ night: 2, seats, playerCount: 9 })))).not.toContain('s9:undertaker');
    expect(ids(buildNightChecklist(ctx({ night: 2, seats, playerCount: 9, executedToday: true })))).not.toContain('s9:undertaker');
    const today: NightContext['today'] = {
      deaths: [{ seatId: 's2', characterId: 'washerwoman', team: 'townsfolk', cause: 'virgin_trigger' }],
      dayAbilities: [],
    };
    expect(ids(buildNightChecklist(ctx({ night: 2, seats, playerCount: 9, executedToday: true, today }))))
      .toEqual(['dusk', 's1:poisoner', 's8:monk', 's6:imp', 's7:ravenkeeper', 's5:empath', 's9:undertaker', 'dawn']);
  });
  it('6 players: no minion or demon info on night 1', () => {
    expect(ids(buildNightChecklist(ctx({ playerCount: 6 })))).not.toContain('minion_info');
    expect(ids(buildNightChecklist(ctx({ playerCount: 6 })))).not.toContain('demon_info');
    expect(ids(buildNightChecklist(ctx({ playerCount: 7 })))).toContain('demon_info');
  });
  it('dead players are skipped', () => {
    const seats = base.map(x => (x.seatId === 's1' ? { ...x, aliveAtDusk: false } : x));
    expect(ids(buildNightChecklist(ctx({ night: 2, seats })))).not.toContain('s1:poisoner');
  });
  it('uses current character after a starpass', () => {
    const seats = base.map(x => (x.seatId === 's1' ? { ...x, characterId: 'imp' } : x.seatId === 's6' ? { ...x, aliveAtDusk: false } : x));
    expect(ids(buildNightChecklist(ctx({ night: 3, seats }))))
      .toEqual(['dusk', 's8:monk', 's1:imp', 's7:ravenkeeper', 's5:empath', 'dawn']);
  });
  it('Scarlet Woman who became the Imp today', () => {
    const seats = [...base.map(x => (x.seatId === 's6' ? { ...x, aliveAtDusk: false } : x)), s('s9', 'imp')];
    expect(ids(buildNightChecklist(ctx({ night: 2, seats, playerCount: 9, becameDemonTodaySeatId: 's9' }))))
      .toEqual(['dusk', 's1:poisoner', 's8:monk', 's9:scarletwoman', 's9:imp', 's7:ravenkeeper', 's5:empath', 'dawn']);
  });
  it('Drunk without a shown character throws', () => {
    const seats = [s('s1', 'drunk'), ...base.slice(1).filter(x => x.characterId !== 'drunk')];
    expect(() => buildNightChecklist(ctx({ seats }))).toThrow('Drunk seat s1 needs a shown character');
  });
  it('carries hints', () => {
    expect(find(buildNightChecklist(ctx()), x => x.actingAs === 'poisoner').hints.join(' ')).toMatch(/no working ability/);
  });
});

describe('checklist is built from the state at dusk', () => {
  it('a Ravenkeeper killed mid-night keeps their row (callers pass aliveAtDusk, not alive-now)', () => {
    const steps = buildNightChecklist(ctx({ night: 2 }));
    expect(ids(steps)).toContain('s7:ravenkeeper');
  });
  it('a player dead before dusk has no row', () => {
    const seats = base.map(x => (x.seatId === 's7' ? { ...x, aliveAtDusk: false } : x));
    expect(ids(buildNightChecklist(ctx({ night: 2, seats })))).not.toContain('s7:ravenkeeper');
  });
});
