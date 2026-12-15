import { getCharacter } from '@/lib/characters';
import { buildNightChecklist } from '@/lib/rules/nightChecklist';
import { nightFacts, standingWhenActed, type FactAction, type FactSeat } from '@/lib/rules/nightFacts';
import type { Db } from '@/server/db';
import { loadActiveEffects } from '@/server/effects';
import {
  actsAfterDemon, becameDemonToday, dawn, demonInPlay, executedToday, liveSourceGone, loadFacts, loadSnapshot, openNight,
} from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill } from '@/server/nightSt';
import { startedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { createTestDb } from '@/server/testDb';
import { G1, G2, G3, G4, G5, G5b, G6, G7 } from '@/test/golden/scenarios';
import { moduleFor } from './registry';
import { buildNightState, standingAt, type NightStep } from './state';
import type { ActiveEffect, DeathCause, Resolution, SeatState } from './types';

const resolution = (r: Partial<Resolution>): Resolution => ({
  outcome: 'recorded', deaths: [], effects: [], roleChanges: [], revivals: [], choices: [], abilityWorked: true, roleChangeCause: 'ability', ...r,
});
const orderOn = (night: number, characterId: string): number | null => {
  const c = getCharacter(characterId);
  return night === 1 ? c.firstNightOrder : c.otherNightOrder;
};

// ------------------------------------------------------------------ parity with nightFacts
interface Checked { seat: string; night: string; poisonedBy: string | null; worked: boolean }
let checked: Checked[] = [];

/**
 * Compares the two engines for every acting seat of the night in progress, just before its dawn:
 * `standingWhenActed(nightFacts(...))`, as dawn and the checklist use it, and `buildNightState`.
 */
async function checkNight(db: Db, gameId: string): Promise<void> {
  const { rows: [game] } = await db.query<{ current_phase: string; script_id: string }>(
    'select current_phase, script_id from games where id = $1', [gameId]);
  const phase = game.current_phase;
  const night = Number(phase.slice(1));
  const snapshot = await loadSnapshot(db, gameId, phase);
  const { facts, actions, overrides } = await loadFacts(db, gameId, phase, snapshot);
  const gone = await liveSourceGone(db, gameId, facts, snapshot);
  const demon = demonInPlay(snapshot);
  const seatOf = new Map(snapshot.map(s => [s.playerId, s.seatId]));
  const { rows: died } = await db.query<{ player_id: string; cause: DeathCause; step_action_id: string }>(
    'select player_id, cause::text as cause, step_action_id from deaths where game_id = $1 and phase = $2', [gameId, phase]);
  const { rows: changed } = await db.query<{ player_id: string; to_character_id: string; to_alignment: 'good' | 'evil'; step_action_id: string }>(
    'select player_id, to_character_id, to_alignment, step_action_id from role_changes where game_id = $1 and phase = $2', [gameId, phase]);

  const checklist = buildNightChecklist({
    scriptId: game.script_id, night, playerCount: snapshot.length, seats: snapshot,
    executedToday: await executedToday(db, gameId, night), becameDemonTodaySeatId: await becameDemonToday(db, gameId, night),
  });
  const steps: NightStep[] = checklist.flatMap(step => {
    if (step.kind !== 'character') return [];
    const action = actions.find(a => a.seatId === step.seatId && a.actingAs === step.actingAs) ?? null;
    return [{
      seatId: step.seatId, actingAs: step.actingAs, order: orderOn(night, step.actingAs)!, action,
      confirmed: action?.outcome ? resolution({
        outcome: action.outcome,
        deaths: died.filter(d => d.step_action_id === action.id)
          .map(d => ({ seatId: seatOf.get(d.player_id)!, cause: d.cause, sourceCharacterId: step.actingAs, sourceSeatId: step.seatId })),
        roleChanges: changed.filter(c => c.step_action_id === action.id)
          .map(c => ({ seatId: seatOf.get(c.player_id)!, toCharacterId: c.to_character_id, toAlignment: c.to_alignment })),
      }) : null,
    }];
  });
  // Nothing that happened tonight is missing from the steps.
  expect(steps.filter(s => s.action).length).toBe(actions.length);
  expect(steps.flatMap(s => s.confirmed?.deaths ?? []).length).toBe(died.length);

  const input = {
    night, carried: await loadActiveEffects(db, gameId, phase), overrides, steps,
    seats: snapshot.map((s): SeatState => ({
      seatId: s.seatId, seatNumber: s.seatNumber, characterId: s.characterId, shownCharacterId: s.drunkShownCharacterId,
      alignment: getCharacter(s.characterId).defaultAlignment, aliveAtDusk: s.aliveAtDusk, alive: s.aliveAtDusk,
    })),
  };
  steps.forEach((step, i) => {
    const seat = snapshot.find(s => s.seatId === step.seatId)!;
    const old = standingWhenActed(facts, seat, actsAfterDemon(step.actingAs, demon), gone);
    const label = { seat: step.actingAs, night: phase };
    expect({ ...label, ...standingAt(buildNightState(input, i), step.seatId) }).toEqual({ ...label, ...old });
    checked.push({ ...label, ...old });
  });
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
    return steps.length;
  }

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

describe('standingAt', () => {
  it('a seat that is not in the game did not work', () => {
    expect(standingAt({ night: 1, seats: [], effects: [] }, 'nobody')).toEqual({ poisonedBy: null, worked: false });
  });
});
