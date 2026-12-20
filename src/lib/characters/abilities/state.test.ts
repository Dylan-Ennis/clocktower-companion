import { getCharacter } from '@/lib/characters';
import { nightFacts, standingWhenActed, type FactAction, type FactSeat, type NightFacts } from '@/lib/rules/nightFacts';
import type { Db } from '@/server/db';
import { markDeath } from '@/server/day';
import { actsAfterDemon, dawn, demonInPlay, loadNight, loadSnapshot, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill } from '@/server/nightSt';
import { startedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { createTestDb } from '@/server/testDb';
import { G1, G2, G3, G4, G5, G5b, G6, G7 } from '@/test/golden/scenarios';
import { moduleFor } from './registry';
import { resolution as resolutionOf } from './resolution';
import { buildNightState, judgedAt, standingAt, type NightStep } from './state';
import type { ActiveEffect, EffectKind, NightState, Resolution, SeatState } from './types';

const resolution = (r: Partial<Resolution>): Resolution => resolutionOf('recorded', r);
const orderOn = (night: number, characterId: string): number | null => {
  const c = getCharacter(characterId);
  return night === 1 ? c.firstNightOrder : c.otherNightOrder;
};

// ------------------------------------------------------------------ parity with nightFacts
/** Who the Monk protects and who the Butler serves by the end of the night, if the ability worked. */
const keptBy = (state: NightState) => {
  const on = (kind: ActiveEffect['effect']) => state.effects.filter(e => e.effect === kind).map(e => e.seatId);
  return { protected: on('protected'), master: on('master') };
};
const keptByFacts = (f: NightFacts) => ({
  protected: f.protectedSeatId ? [f.protectedSeatId] : [], master: f.masterSeatId ? [f.masterSeatId] : [],
});

interface Checked { seat: string; night: string; poisonedBy: string | null; worked: boolean }
let checked: Checked[] = [];

/** Whether tonight's Poisoner is out of play now, as the old code asked it: one Poisoner, judged for the whole night. */
async function poisonerGone(db: Db, gameId: string, facts: NightFacts): Promise<boolean> {
  if (facts.poisonerSeatId === null) return false;
  const { rows: [seat] } = await db.query<{ is_alive: boolean; current_character_id: string }>(
    'select is_alive, current_character_id from seats where game_id = $1 and id = $2', [gameId, facts.poisonerSeatId]);
  return !seat.is_alive || seat.current_character_id !== 'poisoner';
}

/**
 * Compares the two engines for every acting seat of the night in progress, just before its dawn:
 * `standingWhenActed(nightFacts(...))`, as dawn and the checklist used it, and `buildNightState`
 * on the night as the server loads it.
 */
async function checkNight(db: Db, gameId: string): Promise<void> {
  const { rows: [{ current_phase: phase }] } = await db.query<{ current_phase: string }>('select current_phase from games where id = $1', [gameId]);
  const snapshot = await loadSnapshot(db, gameId, phase);
  const night = await loadNight(db, gameId, phase, snapshot);
  const { facts, actions, steps } = night;
  const gone = await poisonerGone(db, gameId, facts);
  const demon = demonInPlay(snapshot);
  const { rows: [{ died }] } = await db.query<{ died: number }>(
    'select count(*)::int as died from deaths where game_id = $1 and phase = $2', [gameId, phase]);
  // Nothing that happened tonight is missing from the steps.
  expect(steps.filter(s => s.action).length).toBe(actions.length);
  expect(steps.flatMap(s => s.confirmed?.deaths ?? []).length).toBe(died);

  steps.forEach((step, i) => {
    if (step.seatId === '') return; // deaths marked by hand: no seat acts
    const seat = snapshot.find(s => s.seatId === step.seatId)!;
    const old = standingWhenActed(facts, seat, actsAfterDemon(step.actingAs, demon), gone);
    const label = { seat: step.actingAs, night: phase };
    expect({ ...label, ...standingAt(buildNightState(night, judgedAt(steps, i)), step.seatId) }).toEqual({ ...label, ...old });
    checked.push({ ...label, ...old });
  });
  expect(keptBy(buildNightState(night, steps.length))).toEqual(keptByFacts(facts));
}

// Every dawn in this file, the golden games' included, first compares the night that is ending.
vi.mock('@/server/night', async importOriginal => {
  const real = await importOriginal<typeof import('@/server/night')>();
  return { ...real, dawn: async (db: Db, gameId: string) => { await checkNight(db, gameId); return real.dawn(db, gameId); } };
});

describe('parity: a played game stands as nightFacts says, for every acting seat of every night', () => {
  beforeEach(() => { checked = []; });
  const nights = () => new Set(checked.map(c => c.night)).size;
  const find = (night: string, seat: string) => checked.find(c => c.night === night && c.seat === seat);

  it.each([
    // The last number is how many nights the game has, so none can be skipped.
    ['G1', G1, 4], ['G2', G2, 3], ['G3', G3, 2], ['G4', G4, 3], ['G5', G5, 2], ['G5b', G5b, 2], ['G6', G6, 2], ['G7', G7, 3],
  ] as const)('%s', async (name, play, count) => {
    await play(await createTestDb());
    expect(nights()).toBe(count);
    if (name === 'G1') expect(find('N1', 'empath')).toMatchObject({ poisonedBy: 'poisoner', worked: false }); // the target acts later
    if (name === 'G5b') expect(find('N2', 'monk')).toMatchObject({ poisonedBy: 'storyteller', worked: false }); // a Storyteller override
  });

  it('a game where the Imp kills the Poisoner', async () => {
    const db = await createTestDb();
    const g = await startedGame(db, ['empath', 'undertaker', 'soldier', 'monk', 'chef', 'fortuneteller', 'washerwoman', 'poisoner', 'scarletwoman', 'imp']);
    const id = (c: string) => g.seatOf(c).id;
    const choose = async (who: string, ...targets: string[]) => {
      const p = (await openPrompt(db, g.seatOf(who)))!;
      await submitPrompt(db, g.seatOf(who), { promptId: p.promptId, targetSeatIds: targets.map(id) });
    };
    await openNight(db, g.gameId);
    await choose('poisoner', 'fortuneteller');
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
    await choose('poisoner', 'empath');
    await choose('imp', 'poisoner');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('poisoner'), newImpSeatId: null });
    await dawn(db, g.gameId);
    expect(nights()).toBe(2);
    expect(find('N1', 'fortuneteller')).toMatchObject({ poisonedBy: 'poisoner', worked: false });
    expect(find('N2', 'empath')).toMatchObject({ poisonedBy: null, worked: true }); // the Poisoner died first
  });
});

describe('parity: what the golden games do not cover', () => {
  const choose = async (db: Db, g: Awaited<ReturnType<typeof startedGame>>, who: string, target: string) => {
    const p = (await openPrompt(db, g.seatOf(who)))!;
    await submitPrompt(db, g.seatOf(who), { promptId: p.promptId, targetSeatIds: [g.seatOf(target).id] });
  };
  beforeEach(() => { checked = []; });

  // Night 1 has no Demon step, so this is where a death marked by hand is hardest to place.
  it('a Poisoner marked dead by hand on night one, for every character who acts then', async () => {
    const db = await createTestDb();
    const cast = ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'soldier', 'butler', 'poisoner', 'spy', 'imp'];
    const stood: Record<string, string | null> = {};
    for (const target of cast.filter(c => !['soldier', 'poisoner', 'imp'].includes(c))) {
      const g = await startedGame(db, cast, { revealRoles: false });
      await openNight(db, g.gameId);
      await choose(db, g, 'poisoner', target);
      await markDeath(db, g.gameId, g.seatOf('poisoner').id);
      checked = [];
      await dawn(db, g.gameId);
      stood[target] = checked.find(c => c.seat === target)!.poisonedBy;
    }
    expect(stood).toEqual({
      washerwoman: 'poisoner', librarian: 'poisoner', investigator: 'poisoner', chef: 'poisoner', // before the Demon's place
      empath: null, fortuneteller: null, butler: null, spy: null,                                 // after it
    });
  });

  it('on a later night: a Poisoner marked dead by hand, and one who picked themself', async () => {
    const db = await createTestDb();
    const cast = ['monk', 'empath', 'undertaker', 'fortuneteller', 'soldier', 'chef', 'washerwoman', 'butler', 'poisoner', 'spy', 'imp'];
    for (const [target, dies] of [['monk', true], ['empath', true], ['butler', true], ['poisoner', false], ['poisoner', true]] as const) {
      const g = await startedGame(db, cast);
      await openNight(db, g.gameId);
      await dawn(db, g.gameId);
      for (const s of g.seats) await revealNext(db, s);
      await openNight(db, g.gameId);
      await choose(db, g, 'poisoner', target);
      await choose(db, g, 'monk', 'chef');
      await choose(db, g, 'butler', 'chef');
      if (dies) await markDeath(db, g.gameId, g.seatOf('poisoner').id);
      checked = [];
      await dawn(db, g.gameId);
      expect(checked.map(c => c.seat)).toEqual(['poisoner', 'monk', 'imp', 'empath', 'fortuneteller', 'butler', 'spy']);
    }
  });
});

describe('parity: every combination of choices', () => {
  const CAST = ['monk', 'drunk', 'empath', 'undertaker', 'butler', 'ravenkeeper', 'spy', 'poisoner', 'scarletwoman', 'imp'];
  const factSeats: FactSeat[] = CAST.map((c, i) => ({
    seatId: c, seatNumber: i + 1, characterId: c, actingAs: c === 'drunk' ? 'fortuneteller' : c, aliveAtDusk: true,
  }));
  const seats: SeatState[] = factSeats.map(s => ({
    seatId: s.seatId, seatNumber: s.seatNumber, characterId: s.characterId, shownCharacterId: s.actingAs === s.characterId ? null : s.actingAs,
    alignment: getCharacter(s.characterId).defaultAlignment, aliveAtDusk: true, alive: true,
  }));
  const kill = (seatId: string): Partial<Resolution> => ({ deaths: [{ seatId, cause: 'demon_kill', sourceCharacterId: 'imp', sourceSeatId: 'imp' }] });
  const passTo = (seatId: string): Partial<Resolution> => ({
    deaths: [{ seatId: 'imp', cause: 'starpass_self_kill', sourceCharacterId: 'imp', sourceSeatId: 'imp' }],
    roleChanges: [{ seatId, toCharacterId: 'imp', toAlignment: 'evil' }],
  });

  /** Compares every acting seat of one night; returns how many there were. */
  function compare(night: number, poisonerPick: string | null, overrides: Record<string, boolean | null>, demon: Partial<Resolution> | null): number {
    const picks: Record<string, string | null> = { poisoner: poisonerPick, monk: 'empath', butler: 'empath', imp: demon ? 'empath' : null };
    const steps = factSeats.flatMap((s): NightStep[] => {
      const order = orderOn(night, s.actingAs);
      if (order === null) return [];
      const target = picks[s.seatId] ?? null;
      return [{
        seatId: s.seatId, actingAs: s.actingAs, order,
        action: target ? { seatId: s.seatId, actingAs: s.actingAs, targetSeatIds: [target] } : null,
        confirmed: s.seatId === 'imp' && demon ? resolution(demon) : null,
      }];
    }).sort((a, b) => a.order - b.order);
    const facts = nightFacts(factSeats, steps.flatMap((s): FactAction[] => (s.action ? [s.action] : [])), overrides);
    const gone = facts.poisonerSeatId !== null
      && !!(demon?.deaths?.some(d => d.seatId === 'poisoner') || demon?.roleChanges?.some(c => c.seatId === 'poisoner'));
    steps.forEach((step, i) => {
      const old = standingWhenActed(facts, factSeats.find(s => s.seatId === step.seatId)!, actsAfterDemon(step.actingAs, 'imp'), gone);
      const now = standingAt(buildNightState({ night, seats, carried: [], overrides, steps }, i), step.seatId);
      if (now.poisonedBy !== old.poisonedBy || now.worked !== old.worked) {
        const label = { night, poisonerPick, overrides, demon, acting: step.actingAs };
        expect({ ...label, ...now }).toEqual({ ...label, ...old });
      }
    });
    const [kept, oldKept] = [keptBy(buildNightState({ night, seats, carried: [], overrides, steps }, steps.length)), keptByFacts(facts)];
    if (JSON.stringify(kept) !== JSON.stringify(oldKept)) expect({ night, poisonerPick, overrides, demon, ...kept }).toEqual(oldKept);
    if (oldKept.protected.length) seen.add('protected'); else seen.add('not protected');
    if (oldKept.master.length) seen.add('master'); else seen.add('no master');
    return steps.length;
  }
  const seen = new Set<string>();

  it.each([1, 2])('night %i: the Poisoner’s pick, the Storyteller’s call and what the Demon did', night => {
    const overrideSets: Record<string, boolean | null>[] = [{}, ...CAST.flatMap(c => [{ [c]: true }, { [c]: false }, { [c]: null }])];
    const demonResults = night === 1 ? [null]
      : [null, {}, ...CAST.filter(c => c !== 'imp').map(kill), passTo('poisoner'), passTo('scarletwoman'), passTo('spy')];
    const poisonerPicks = [null, ...CAST.filter(c => c !== 'poisoner')];
    let compared = 0;
    for (const pick of poisonerPicks) {
      for (const overrides of overrideSets) {
        for (const demon of demonResults) compared += compare(night, pick, overrides, demon);
      }
    }
    const acting = factSeats.filter(s => orderOn(night, s.actingAs) !== null).length;
    expect(compared).toBe(poisonerPicks.length * overrideSets.length * demonResults.length * acting);
    // Both answers came up for the Monk and the Butler, so the comparison meant something.
    if (night === 2) expect([...seen].sort()).toEqual(['master', 'no master', 'not protected', 'protected']);
  });

  // The one known difference, pinned: nightFacts has a single answer for the whole night.
  it('a Poisoner who picks themself is healthy before that choice; only after it do the two agree', () => {
    const action = { seatId: 'poisoner', actingAs: 'poisoner', targetSeatIds: ['poisoner'] };
    const input = { night: 2, seats, carried: [], overrides: {}, steps: [{ seatId: 'poisoner', actingAs: 'poisoner', order: 2, action, confirmed: null }] };
    const old = standingWhenActed(nightFacts(factSeats, [action], {}), { seatId: 'poisoner', characterId: 'poisoner' }, false, false);
    expect(standingAt(buildNightState(input, 0), 'poisoner')).toEqual({ poisonedBy: null, worked: true });
    expect(old).toEqual({ poisonedBy: 'poisoner', worked: false });
    expect(standingAt(buildNightState(input, 1), 'poisoner')).toEqual(old);
  });
});

// ------------------------------------------------------------------ the builder itself
describe('buildNightState', () => {
  const seats = ['sailor', 'innkeeper', 'gambler', 'professor', 'poisoner', 'imp'].map((characterId, i): SeatState => ({
    seatId: characterId, seatNumber: i + 1, characterId, shownCharacterId: null,
    alignment: getCharacter(characterId).defaultAlignment, aliveAtDusk: true, alive: true,
  }));
  const step = (seatId: string, opts: Partial<NightStep> = {}): NightStep => ({ seatId, actingAs: seatId, order: 0, action: null, confirmed: null, ...opts });
  const confirmed = (seatId: string, r: Partial<Resolution>) => step(seatId, { confirmed: resolution(r) });
  const effect = (seatId: string, kind: ActiveEffect['effect'], source: string): ActiveEffect =>
    ({ seatId, effect: kind, sourceSeatId: source, sourceCharacterId: source, needsLiveSource: false });
  const death = (seatId: string) => ({ seatId, cause: 'demon_kill' as const, sourceCharacterId: 'imp', sourceSeatId: 'imp' });
  const build = (steps: NightStep[], before: number, opts: Partial<Parameters<typeof buildNightState>[0]> = {}) =>
    buildNightState({ night: 2, seats, carried: [], overrides: {}, steps, ...opts }, before);
  const at = (state: ReturnType<typeof build>, seatId: string) => state.seats.find(s => s.seatId === seatId)!;

  it('a confirmed death shows to later steps only', () => {
    const steps = [confirmed('imp', { deaths: [death('gambler')] }), step('professor')];
    expect(at(build(steps, 0), 'gambler').alive).toBe(true);
    expect(at(build(steps, 1), 'gambler')).toMatchObject({ alive: false, aliveAtDusk: true });
  });

  it('a step not confirmed yet changes nothing', () => {
    const steps = [step('imp', { action: { seatId: 'imp', actingAs: 'imp', targetSeatIds: ['gambler'] } })];
    expect(build(steps, 1)).toEqual({ night: 2, seats, effects: [] });
  });

  it('a drunk effect from one step makes the next step’s seat unhealthy', () => {
    const steps = [confirmed('sailor', { effects: [effect('innkeeper', 'drunk', 'sailor')] }), step('innkeeper')];
    expect(standingAt(build(steps, 0), 'innkeeper')).toEqual({ poisonedBy: null, worked: true });
    expect(standingAt(build(steps, 1), 'innkeeper')).toEqual({ poisonedBy: null, worked: false });
  });

  it('a seat made unhealthy earlier tonight adds no automatic effect', () => {
    const poison = step('poisoner', { action: { seatId: 'poisoner', actingAs: 'poisoner', targetSeatIds: ['imp'] } });
    expect(standingAt(build([poison], 1), 'imp').poisonedBy).toBe('poisoner');
    const drunkFirst = confirmed('sailor', { effects: [effect('poisoner', 'drunk', 'sailor')] });
    expect(standingAt(build([drunkFirst, poison], 2), 'imp')).toEqual({ poisonedBy: null, worked: true });
  });

  it('effects carried in from before tonight count from the first step', () => {
    expect(standingAt(build([], 0, { carried: [effect('gambler', 'drunk', 'sailor')] }), 'gambler').worked).toBe(false);
  });

  it('carried poison is named for its character, ends with its source, and the Storyteller can clear it', () => {
    const carried: ActiveEffect[] = [{ ...effect('gambler', 'poisoned', 'poisoner'), needsLiveSource: true }];
    const steps = [confirmed('imp', { deaths: [death('poisoner')] })];
    expect(standingAt(build(steps, 0, { carried }), 'gambler')).toEqual({ poisonedBy: 'poisoner', worked: false });
    expect(standingAt(build(steps, 1, { carried }), 'gambler')).toEqual({ poisonedBy: null, worked: true });
    expect(standingAt(build(steps, 0, { carried, overrides: { gambler: false } }), 'gambler')).toEqual({ poisonedBy: null, worked: true });
  });

  it('poison from a confirmed step leaves the Storyteller’s own call in place (ruling B11)', () => {
    const steps = [confirmed('poisoner', { effects: [{ ...effect('gambler', 'poisoned', 'poisoner'), needsLiveSource: true }] }), confirmed('imp', { deaths: [death('poisoner')] })];
    const overrides = { gambler: true };
    expect(standingAt(build(steps, 1, { overrides }), 'gambler')).toEqual({ poisonedBy: 'poisoner', worked: false });
    // The character's poison went with its source; the Storyteller's has no source to lose.
    expect(standingAt(build(steps, 2, { overrides }), 'gambler')).toEqual({ poisonedBy: 'storyteller', worked: false });
  });

  it('a confirmed effect that names no source character takes its flags from the step’s character', () => {
    const steps = [confirmed('innkeeper', { effects: [{ ...effect('gambler', 'safe', 'innkeeper'), sourceCharacterId: null }] })];
    expect(build(steps, 1).effects).toEqual([{ ...effect('gambler', 'safe', 'innkeeper'), needsLiveSource: true, needsHealthySource: true }]);
  });

  it('a role change shows the new character and alignment to later steps', () => {
    const steps = [confirmed('imp', { roleChanges: [{ seatId: 'gambler', toCharacterId: 'sailor', toAlignment: 'evil' }] })];
    expect(at(build(steps, 0), 'gambler')).toMatchObject({ characterId: 'gambler', alignment: 'good' });
    expect(at(build(steps, 1), 'gambler')).toMatchObject({ characterId: 'sailor', alignment: 'evil' });
  });

  it('a revival shows as alive to later steps', () => {
    const dead = seats.map(s => (s.seatId === 'gambler' ? { ...s, aliveAtDusk: false, alive: false } : s));
    const steps = [confirmed('professor', { revivals: [{ seatId: 'gambler' }] })];
    expect(at(build(steps, 1, { seats: dead }), 'gambler')).toMatchObject({ alive: true, aliveAtDusk: false });
  });

  it('a revived player has their once-per-game ability back; nobody else does', () => {
    const dead = seats.map(s => (s.seatId === 'gambler' ? { ...s, aliveAtDusk: false, alive: false } : s));
    const carried = [effect('gambler', 'used', 'gambler'), effect('imp', 'used', 'imp')];
    const steps = [confirmed('professor', { revivals: [{ seatId: 'gambler' }] })];
    expect(build(steps, 1, { seats: dead, carried }).effects.map(e => e.seatId)).toEqual(['imp']);
  });

  it('never changes what it was given', () => {
    const input = {
      night: 2, seats, carried: [effect('imp', 'used', 'imp')], overrides: { sailor: true },
      steps: [confirmed('imp', { deaths: [death('gambler')], effects: [effect('sailor', 'drunk', 'imp')] })],
    };
    const before = structuredClone(input);
    buildNightState(input, 1);
    expect(input).toEqual(before);
  });

  describe('the source flags come from the source character’s module (ruling B9)', () => {
    const innkeeper = moduleFor('innkeeper');
    const original = innkeeper.effectTraits;
    afterEach(() => { innkeeper.effectTraits = original; });

    it('fills both flags on a confirmed step’s effects', () => {
      innkeeper.effectTraits = { safe: { needsHealthySource: true }, drunk: { needsLiveSource: true } };
      const [safe, drunk, other] = [effect('sailor', 'safe', 'innkeeper'), effect('gambler', 'drunk', 'innkeeper'), effect('imp', 'used', 'professor')];
      expect(build([confirmed('innkeeper', { effects: [safe, drunk, other] })], 1).effects).toEqual([
        { ...safe, needsLiveSource: false, needsHealthySource: true },
        { ...drunk, needsLiveSource: true, needsHealthySource: false },
        { ...other, needsLiveSource: false, needsHealthySource: false },
      ]);
    });

    it('an effect that needs a healthy source stays in the state but does not count while its source is drunk', () => {
      innkeeper.effectTraits = { drunk: { needsHealthySource: true } };
      const steps = [confirmed('innkeeper', { effects: [effect('gambler', 'drunk', 'innkeeper')] })];
      expect(standingAt(build(steps, 1), 'gambler').worked).toBe(false);
      const sourceDrunk = build(steps, 1, { carried: [effect('innkeeper', 'drunk', 'sailor')] });
      expect(sourceDrunk.effects.map(e => e.seatId)).toEqual(['innkeeper', 'gambler']);
      expect(standingAt(sourceDrunk, 'gambler').worked).toBe(true);
    });
  });
});

// Ruling B13, over a night: the Sailor's drink on the Gambler, and what becomes of the Sailor.
describe('a drink follows the Sailor', () => {
  const seats = ['sailor', 'gambler', 'innkeeper', 'professor', 'po'].map((characterId, i): SeatState => ({
    seatId: characterId, seatNumber: i + 1, characterId, shownCharacterId: null,
    alignment: getCharacter(characterId).defaultAlignment, aliveAtDusk: true, alive: true,
  }));
  const on = (seatId: string, kind: EffectKind, source: string | null): ActiveEffect =>
    ({ seatId, effect: kind, sourceSeatId: source, sourceCharacterId: source, needsLiveSource: false });
  const confirmed = (who: string, parts: Partial<Resolution>): NightStep =>
    ({ seatId: who, actingAs: who, order: 0, action: null, confirmed: resolution(parts) });
  const death = (seatId: string) => ({ seatId, cause: 'demon_kill' as const, sourceCharacterId: 'po', sourceSeatId: 'po' });
  const sober = (steps: NightStep[], who: string, upTo = steps.length) => standingAt(buildNightState({ night: 2, seats, carried: [], overrides: {}, steps }, upTo), who).worked;
  const drink = confirmed('sailor', { effects: [on('gambler', 'drunk', 'sailor')] });

  it('ends when the Sailor dies, and a revival does not bring it back', () => {
    const steps = [drink, confirmed('po', { deaths: [death('sailor')] }), confirmed('professor', { revivals: [{ seatId: 'sailor' }] })];
    expect([1, 2, 3].map(n => sober(steps, 'gambler', n))).toEqual([false, true, true]);
  });

  it('a revival of someone else, or of a player who was not dead, ends nothing', () => {
    const steps = [drink, confirmed('po', { deaths: [death('innkeeper')] }), confirmed('professor', { revivals: [{ seatId: 'innkeeper' }, { seatId: 'sailor' }] })];
    expect(sober(steps, 'gambler')).toBe(false);
  });

  it('pauses while the Sailor is drunk, and that chain follows the next one', () => {
    const onSailor = confirmed('innkeeper', { effects: [on('sailor', 'drunk', 'innkeeper')] });
    expect(sober([drink, onSailor], 'gambler')).toBe(true);
    const onInnkeeper = confirmed('professor', { effects: [on('innkeeper', 'poisoned', null)] });
    const steps = [drink, onSailor, onInnkeeper];
    expect(['innkeeper', 'sailor', 'gambler'].map(who => sober(steps, who))).toEqual([false, true, false]);
  });

  it('a Sailor or Innkeeper drunk by their own doing stays drunk', () => {
    expect(sober([confirmed('sailor', { effects: [on('sailor', 'drunk', 'sailor')] })], 'sailor')).toBe(false);
    expect(sober([confirmed('innkeeper', { effects: [on('innkeeper', 'safe', 'innkeeper'), on('innkeeper', 'drunk', 'innkeeper')] })], 'innkeeper')).toBe(false);
  });
});

describe('standingAt', () => {
  it('a seat that is not in the game did not work', () => {
    expect(standingAt({ night: 1, seats: [], effects: [] }, 'nobody')).toEqual({ poisonedBy: null, worked: false });
  });
});
