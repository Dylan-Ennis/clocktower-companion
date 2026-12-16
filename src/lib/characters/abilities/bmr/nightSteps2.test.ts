// The night steps of the Godfather, Grandmother, Moonchild and Gossip, played through the server.
import { getCharacter } from '@/lib/characters';
import { markDeath } from '@/server/day';
import type { Db } from '@/server/db';
import { dawn, openNight } from '@/server/night';
import { sendInfo } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { confirmStep, undoGenericStep } from '@/server/steps';
import { createTestDb } from '@/server/testDb';
import { moduleFor } from '../registry';
import type { ActiveEffect, DeathCause, NightState, SeatState, StepResult, WakeContext } from '../types';

// 10 players, 6/1/2/1 with the Godfather. The Tea Lady sits between the Gossip and the Innkeeper.
const CAST = ['gossip', 'tealady', 'innkeeper', 'sailor', 'grandmother', 'chambermaid', 'moonchild', 'godfather', 'assassin', 'shabaloth'];

let db: Db;
let g: StartedGame;
const allowBefore = process.env.ALLOW_UNRELEASED_SCRIPTS;
beforeAll(() => { process.env.ALLOW_UNRELEASED_SCRIPTS = '1'; });
afterAll(() => {
  if (allowBefore === undefined) delete process.env.ALLOW_UNRELEASED_SCRIPTS;
  else process.env.ALLOW_UNRELEASED_SCRIPTS = allowBefore;
});

const id = (c: string) => g.seatOf(c).id;
const player = (c: string) => g.seatOf(c).playerId;
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message?: string }) => e);
const toDay = async () => {
  await dawn(db, g.gameId);
  for (const s of g.seats) await revealNext(db, s);
};
/** The first day, with the Chambermaid as the grandchild. */
beforeEach(async (ctx) => {
  if (ctx.task.name.startsWith('rule:')) return;
  db = await createTestDb();
  g = await startedGame(db, CAST, { scriptId: 'bad-moon-rising' });
  await openNight(db, g.gameId);
  await sendInfo(db, g.gameId, id('grandmother'), { draft: { type: 'character', characterId: 'chambermaid', playerSeatId: id('chambermaid') } });
  await toDay();
});
const night = () => openNight(db, g.gameId);
const mark = (who: string) => markDeath(db, g.gameId, id(who));
const poison = (who: string, on: boolean | null = true) => setPoisonOverride(db, g.gameId, id(who), on);
/** What the day's own screens will write (later tasks): a Gossip's true statement, a Moonchild's pick. */
const dayAbility = (who: string, result: string, target: string | null = null, phase = 'D1') => db.query(
  'insert into day_abilities (game_id, phase, player_id, character_id, target_id, result) values ($1, $2, $3, $4, $5, $6)',
  [g.gameId, phase, player(who), who, target && player(target), result]);
const pick = async (who: string, ...targets: string[]) =>
  submitPrompt(db, g.seatOf(who), { promptId: (await openPrompt(db, g.seatOf(who)))!.promptId, targetSeatIds: targets.map(id) });
const row = async (who: string) =>
  (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.seatId === id(who));
const step = async (who: string) => (await row(who))?.step ?? null;
const confirm = async (who: string, more: Partial<StepResult> = {}) =>
  confirmStep(db, g.gameId, { seatId: id(who), result: { ...(await step(who))!.prefill, ...more } });
const undo = (who: string) => undoGenericStep(db, g.gameId, id(who));
const choose = async (who: string, ...targets: string[]) => { await pick(who, ...targets); await confirm(who); };
const alive = async (who: string) => (await db.query<{ is_alive: boolean }>('select is_alive from seats where id = $1', [id(who)])).rows[0].is_alive;
const deathOf = async (who: string) => (await db.query(
  'select cause::text as cause, caused_by_player_id, source_character_id from deaths where game_id = $1 and player_id = $2', [g.gameId, player(who)])).rows[0];
const by = (who: string) => ({ cause: 'ability', caused_by_player_id: player(who), source_character_id: who });
const dying = (who: string) => [{ seatId: id(who), cause: 'ability' as const }];

// ---------------------------------------------------------------- the rules alone, without a database
const seat = (characterId: string, i: number): SeatState => ({
  seatId: characterId, seatNumber: i + 1, characterId, shownCharacterId: null,
  alignment: getCharacter(characterId).defaultAlignment, aliveAtDusk: true, alive: true,
});
const state = (cast: string[], more: Partial<NightState> = {}): NightState => ({ night: 2, seats: cast.map(seat), effects: [], seed: 'game:N2', ...more });
const act = (who: string, s: NightState) => moduleFor(who).resolve!({ seatId: who, actingAs: who, targetSeatIds: [] }, s);
const wakes = (who: string, more: Partial<WakeContext>) => moduleFor(who).wakes!({
  night: 2, seat: seat(who, 0), executedToday: false, becameDemonTodaySeatId: null, today: { deaths: [], dayAbilities: [] }, tonightDeaths: [], ...more,
});

describe('the Godfather', () => {
  it('rule: wakes after a day an Outsider died, however they died, and on the first night', () => {
    const died = (characterId: string, cause: DeathCause) =>
      ({ today: { deaths: [{ seatId: 's', characterId, team: getCharacter(characterId).team, cause }], dayAbilities: [] } });
    for (const cause of ['execution', 'ability', 'other'] as const) expect(wakes('godfather', died('tinker', cause))).toBe(true);
    expect(wakes('godfather', died('gossip', 'execution'))).toBe(false);
    expect(wakes('godfather', died('godfather', 'execution'))).toBe(false);
    expect(wakes('godfather', {})).toBe(false);
    expect(wakes('godfather', { night: 1 })).toBe(true);
    expect([...moduleFor('godfather').outsiderShifts!].sort()).toEqual([-1, 1]);
  });

  it('kills once after an Outsider’s death by day; a Sailor survives it', async () => {
    await mark('moonchild');
    await night();
    expect(await row('godfather')).toMatchObject({ realPrompt: true, step: null });
    await pick('godfather', 'sailor');
    expect(await step('godfather')).toMatchObject({ prefill: { outcome: 'blocked', blockedBy: 'sailor', deaths: [] } });
    await poison('sailor');
    await confirm('godfather');
    expect(await deathOf('sailor')).toEqual(by('godfather'));
    expect(await alive('sailor')).toBe(false);
  });

  it('is not asked when nobody, or only a Townsfolk, died that day, nor for an Outsider who died by night', async () => {
    await mark('chambermaid');
    await night();
    expect(await row('godfather')).toBeUndefined();
    expect(await openPrompt(db, g.seatOf('godfather'))).toMatchObject({ title: 'Pick the player you suspect most' });
    await mark('moonchild');
    await toDay();
    await night();
    expect(await row('godfather')).toBeUndefined();
  });

  it('a poisoned one kills nobody, and one killed first does nothing', async () => {
    await mark('moonchild');
    await night();
    await pick('godfather', 'chambermaid');
    await poison('godfather');
    expect((await step('godfather'))!.prefill).toMatchObject({ outcome: 'poisoned_no_effect', deaths: [] });
    await poison('godfather', null);
    await choose('shabaloth', 'godfather', 'grandmother');
    expect((await step('godfather'))!.prefill).toMatchObject({ outcome: 'no_action', deaths: [] });
  });

  it('each killer is judged with the deaths before: once the Demon has killed the Tea Lady, her neighbour can die', async () => {
    await mark('moonchild');
    await night();
    await pick('godfather', 'gossip');
    expect((await step('godfather'))!.prefill).toMatchObject({ outcome: 'blocked', blockedBy: 'tealady' });
    await choose('shabaloth', 'tealady', 'assassin');
    expect((await step('godfather'))!.prefill.deaths).toEqual(dying('gossip'));
    await confirm('godfather');
    await undo('shabaloth');
    expect((await step('godfather'))!).toMatchObject({ outOfDate: true, prefill: { blockedBy: 'tealady', deaths: [] } });
  });
});

describe('the Grandmother', () => {
  it('dies with her grandchild when the Demon kills them, and the step goes when that kill is undone', async () => {
    await night();
    expect(await row('grandmother')).toBeUndefined();
    await choose('shabaloth', 'chambermaid', 'assassin');
    expect(await step('grandmother')).toMatchObject({ confirmed: null, prefill: { outcome: 'recorded', deaths: dying('grandmother') } });
    await confirm('grandmother');
    expect(await deathOf('grandmother')).toEqual(by('grandmother'));

    // The kill is taken back: her step stays on the list, so her death can't be left behind unseen.
    await undo('shabaloth');
    expect(await step('grandmother')).toMatchObject({ outOfDate: true, confirmed: { deaths: dying('grandmother') }, prefill: { outcome: 'no_action', deaths: [] } });
    expect(await errOf(dawn(db, g.gameId))).toMatchObject({ message: 'Check the steps marked out of date' });
    await undo('grandmother');
    expect(await alive('grandmother')).toBe(true);
    expect(await row('grandmother')).toBeUndefined();
  });

  it('lives when anything else kills the grandchild, or the Demon kills someone else', async () => {
    await mark('moonchild');
    await night();
    await choose('shabaloth', 'assassin', 'tealady');
    expect(await row('grandmother')).toBeUndefined();
    await choose('godfather', 'chambermaid');
    expect(await alive('chambermaid')).toBe(false);
    expect(await row('grandmother')).toBeUndefined();
  });

  it('lives while she is poisoned, or when something protects her', async () => {
    await night();
    await choose('innkeeper', 'grandmother', 'assassin');
    await choose('shabaloth', 'chambermaid', 'godfather');
    // Not the one the Innkeeper made drunk, or she would be unhealthy either way.
    await confirm('innkeeper', { effects: (await step('innkeeper'))!.prefill.effects.map(e => (e.effect === 'drunk' ? { ...e, seatId: id('assassin') } : e)) });
    expect((await step('grandmother'))!.prefill).toMatchObject({ outcome: 'blocked', blockedBy: 'innkeeper', deaths: [] });
    await undo('innkeeper');
    await poison('grandmother');
    expect((await step('grandmother'))!.prefill).toMatchObject({ outcome: 'poisoned_no_effect', deaths: [] });
  });

  it('is asked nothing on the first night: that row is only for what she learns', async () => {
    const other = await startedGame(db, CAST, { scriptId: 'bad-moon-rising', groupId: g.groupId });
    await openNight(db, other.gameId);
    const first = (await nightView(db, other.gameId)).rows.find(r => r.kind === 'character' && r.actingAs === 'grandmother');
    expect(first).toMatchObject({ step: null, info: { kind: 'grandmother' } });
  });
});

describe('the Moonchild', () => {
  const chose = async (target: string) => {
    await mark('moonchild');
    await dayAbility('moonchild', 'moonchild_pick', target);
    await night();
  };

  it('dead as they are, kills the good player they picked that day', async () => {
    await chose('chambermaid');
    expect(await step('moonchild')).toMatchObject({ confirmed: null, prefill: { outcome: 'recorded', deaths: dying('chambermaid') } });
    await confirm('moonchild');
    expect(await deathOf('chambermaid')).toEqual(by('moonchild'));
    await toDay();
    await night();
    expect(await row('moonchild')).toBeUndefined();
  });

  it('kills nobody evil', async () => {
    await chose('assassin');
    expect((await step('moonchild'))!.prefill).toMatchObject({ outcome: 'recorded', deaths: [] });
  });

  it('kills nobody while poisoned at night, nor someone whose ability or protection saves them', async () => {
    await chose('sailor');
    expect((await step('moonchild'))!.prefill).toMatchObject({ outcome: 'blocked', blockedBy: 'sailor', deaths: [] });
    await poison('moonchild');
    expect((await step('moonchild'))!.prefill).toMatchObject({ outcome: 'poisoned_no_effect', deaths: [] });
  });

  it('has no step when they picked nobody', async () => {
    await mark('moonchild');
    await night();
    expect(await row('moonchild')).toBeUndefined();
  });

  it('rule: goes by the side the player was on when picked, and by the last pick', () => {
    const picked = (targetSeatId: string) => ({ seatId: 'moonchild', characterId: 'moonchild', targetSeatId, result: 'moonchild_pick' });
    const s = state(['moonchild', 'goon', 'po', 'gossip']);
    const goon = (atDusk: 'good' | 'evil', alignment: 'good' | 'evil') => act('moonchild', {
      ...s, seats: s.seats.map(x => (x.seatId === 'goon' ? { ...x, alignment, alignmentAtDusk: atDusk } : x)), today: { deaths: [], dayAbilities: [picked('goon')] },
    }).deaths.map(d => d.seatId);
    expect(goon('good', 'evil')).toEqual(['goon']);
    expect(goon('evil', 'good')).toEqual([]);
    expect(act('moonchild', { ...s, today: { deaths: [], dayAbilities: [picked('po'), picked('gossip')] } }).deaths.map(d => d.seatId)).toEqual(['gossip']);
    expect(act('moonchild', s)).toMatchObject({ outcome: 'no_action' });
  });
});

describe('the Gossip', () => {
  const trueGossip = async () => { await dayAbility('gossip', 'gossip_true'); await night(); };
  const victims = async () => (await step('gossip'))!.choices.flatMap(c => (c.kind === 'pick_victim' ? c.victims.map(v => v.death.seatId) : []));
  const seatsOf = (...who: string[]) => who.map(id);

  it('only a true statement gives a step: nobody filled in, every living player who could die listed', async () => {
    await dayAbility('gossip', 'gossip_false');
    await night();
    expect(await row('gossip')).toBeUndefined();
    await toDay();
    await mark('moonchild');
    await dayAbility('gossip', 'gossip_true', null, 'D2');
    await night();
    expect((await step('gossip'))!.prefill).toMatchObject({ outcome: 'recorded', deaths: [] });
    // Not the dead Moonchild, the Sailor, or the Tea Lady's neighbours.
    expect(await victims()).toEqual(seatsOf('tealady', 'grandmother', 'chambermaid', 'godfather', 'assassin', 'shabaloth'));
  });

  it('the Storyteller picks who dies, or nobody; anyone not listed is refused', async () => {
    await trueGossip();
    expect((await errOf(confirm('gossip', { deaths: dying('sailor') })))?.code).toBe('INVALID_INPUT');
    expect((await errOf(confirm('gossip', { deaths: [...dying('assassin'), ...dying('tealady')] })))?.code).toBe('INVALID_INPUT');
    await confirm('gossip', { deaths: dying('assassin') });
    expect(await deathOf('assassin')).toEqual(by('gossip'));
    expect(await step('gossip')).toMatchObject({ outOfDate: false, confirmed: { deaths: dying('assassin') } });
    await confirm('gossip');
    expect(await alive('assassin')).toBe(true);
    expect(await step('gossip')).toMatchObject({ outOfDate: false, confirmed: { outcome: 'recorded', deaths: [] } });
    await toDay();
  });

  it('goes out of date when the player picked could no longer die, or there is suddenly nobody to pick', async () => {
    await trueGossip();
    await confirm('gossip', { deaths: dying('assassin') });
    await choose('shabaloth', 'chambermaid', 'godfather');
    expect((await step('gossip'))!.outOfDate).toBe(false);
    await undo('shabaloth');
    await choose('innkeeper', 'assassin', 'grandmother');
    expect((await step('gossip'))!.outOfDate).toBe(true);
    await confirm('gossip');
    expect((await step('gossip'))!.outOfDate).toBe(false);
    await poison('gossip');
    expect((await step('gossip'))!.outOfDate).toBe(true);
  });

  it('a poisoned or drunk one kills nobody, and a dead one has no step at all', async () => {
    await trueGossip();
    await poison('gossip');
    expect(await step('gossip')).toMatchObject({ choices: [], prefill: { outcome: 'recorded', deaths: [] } });
    expect((await row('gossip'))!.worked).toBe(false);
    await confirm('gossip');
    const { rows: [saved] } = await db.query('select ability_worked from night_actions where game_id = $1 and player_id = $2', [g.gameId, player('gossip')]);
    expect(saved).toEqual({ ability_worked: false });
    await undo('gossip');
    await poison('gossip', null);
    await choose('shabaloth', 'tealady', 'gossip');
    expect(await step('gossip')).toBeNull();
  });

  it('rule: a victim who would only seem to die is listed with what that leaves', () => {
    const [choice] = act('gossip', state(['gossip', 'zombuul', 'sailor', 'fool'])).choices;
    const marks = (effects: ActiveEffect[]) => effects.map(e => e.effect);
    expect(choice.kind === 'pick_victim' && choice.victims.map(v => [v.death.seatId, marks(v.effects)]))
      .toEqual([['gossip', []], ['zombuul', ['appears_dead', 'used']]]);
  });
});

it('the steps the Storyteller runs alone are no waking: the Chambermaid counts neither the Gossip nor the Grandmother', async () => {
  await dayAbility('gossip', 'gossip_true');
  await night();
  await choose('shabaloth', 'assassin', 'tealady');
  await confirm('gossip');
  await pick('chambermaid', 'gossip', 'grandmother');
  expect((await row('chambermaid'))!.info!.suggestion).toEqual({ type: 'number', number: 0 });
});
