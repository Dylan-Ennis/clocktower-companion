// The night steps of the Godfather, Grandmother, Moonchild, Gossip, Goon and Lunatic, played through the server.
import { getCharacter } from '@/lib/characters';
import { markDeath } from '@/server/day';
import type { Db } from '@/server/db';
import { endGame } from '@/server/endGame';
import { dawn, openNight } from '@/server/night';
import { sendInfo } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, reopenPrompt, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { phoneView, revealNext } from '@/server/phone';
import { confirmStep, undoGenericStep } from '@/server/steps';
import { tableView } from '@/server/table';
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
/** A game on its first day. With a Grandmother, the Chambermaid is her grandchild. */
const dayOne = async (cast = CAST, drunkShown?: string) => {
  db = await createTestDb();
  g = await startedGame(db, cast, { scriptId: 'bad-moon-rising', drunkShown });
  await openNight(db, g.gameId);
  if (cast.includes('grandmother')) {
    await sendInfo(db, g.gameId, id('grandmother'), { draft: { type: 'character', characterId: 'chambermaid', playerSeatId: id('chambermaid') } });
  }
  await toDay();
};
const night = () => openNight(db, g.gameId);
const mark = (who: string) => markDeath(db, g.gameId, id(who));
const poison = (who: string, on: boolean | null = true) => setPoisonOverride(db, g.gameId, id(who), on);
/** What the day's own screens will write (later tasks): a Gossip's true statement, a Moonchild's pick. */
const dayAbility = (who: string, result: string, target: string | null = null, phase = 'D1') => db.query(
  'insert into day_abilities (game_id, phase, player_id, character_id, target_id, result) values ($1, $2, $3, $4, $5, $6)',
  [g.gameId, phase, player(who), who, target && player(target), result]);
const answer = async (who: string, targets: string[], characterId: string | null = null) =>
  submitPrompt(db, g.seatOf(who), { promptId: (await openPrompt(db, g.seatOf(who)))!.promptId, targetSeatIds: targets.map(id), characterId });
const pick = (who: string, ...targets: string[]) => answer(who, targets);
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
const act = (who: string, s: NightState, ...targetSeatIds: string[]) => moduleFor(who).resolve!({ seatId: who, actingAs: who, targetSeatIds }, s);
const wakes = (who: string, more: Partial<WakeContext>) => moduleFor(who).wakes!({
  night: 2, seat: seat(who, 0), executedToday: false, becameDemonTodaySeatId: null, today: { deaths: [], dayAbilities: [] }, tonightDeaths: [], ...more,
});

describe('the rules alone', () => {
  it('the Godfather wakes after a day an Outsider died, however they died, and on the first night', () => {
    const died = (characterId: string, cause: DeathCause) =>
      ({ today: { deaths: [{ seatId: 's', characterId, team: getCharacter(characterId).team, cause }], dayAbilities: [] } });
    for (const cause of ['execution', 'ability', 'other'] as const) expect(wakes('godfather', died('tinker', cause))).toBe(true);
    expect(wakes('godfather', died('gossip', 'execution'))).toBe(false);
    expect(wakes('godfather', died('godfather', 'execution'))).toBe(false);
    expect(wakes('godfather', {})).toBe(false);
    expect(wakes('godfather', { night: 1 })).toBe(true);
    expect([...moduleFor('godfather').outsiderShifts!].sort()).toEqual([-1, 1]);
  });

  it('the Moonchild goes by the side the player was on when picked, and by the last pick', () => {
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

  it('the Gossip’s victim who would only seem to die is listed with what that leaves', () => {
    const [choice] = act('gossip', state(['gossip', 'zombuul', 'sailor', 'fool'])).choices;
    const marks = (effects: ActiveEffect[]) => effects.map(e => e.effect);
    expect(choice.kind === 'pick_victim' && choice.victims.map(v => [v.death.seatId, marks(v.effects)]))
      .toEqual([['gossip', []], ['zombuul', ['appears_dead', 'used']]]);
  });
});

describe('the Godfather', () => {
  beforeEach(() => dayOne());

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
  beforeEach(() => dayOne());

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
  beforeEach(() => dayOne());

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
});

describe('the Gossip', () => {
  beforeEach(() => dayOne());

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
});

describe('a Gossip’s victim who was saved or only seemed to die, when that is taken back (the death is then no longer what it was)', () => {
  const ZOMBUUL = CAST.map(c => (c === 'shabaloth' ? 'zombuul' : c));
  const gossipKills = async (who: string) => {
    const v = (await step('gossip'))!.choices.flatMap(c => (c.kind === 'pick_victim' ? c.victims : [])).find(x => x.death.seatId === id(who))!;
    await confirm('gossip', { deaths: dying(who), effects: v.effects.map(({ seatId, effect, endsPhase }) => ({ seatId, effect, endsPhase: endsPhase ?? null })) });
  };
  const stale = async () => {
    expect((await step('gossip'))!.outOfDate).toBe(true);
    expect((await errOf(dawn(db, g.gameId)))?.code).toBe('INVALID_STATE');
  };

  it('a Zombuul whose own step faked its death', async () => {
    await dayOne(ZOMBUUL);
    await dayAbility('gossip', 'gossip_true');
    await night();
    await choose('zombuul', 'zombuul');
    await gossipKills('zombuul');
    expect(await alive('zombuul')).toBe(false);
    expect((await step('gossip'))!.outOfDate).toBe(false);
    await undo('zombuul');
    await stale();
    await gossipKills('zombuul'); // Now its first death, so it only seems to die.
    expect([await alive('zombuul'), (await step('gossip'))!.outOfDate]).toEqual([true, false]);
    // Its own step comes first, so it cannot fake a death on top of the Gossip's.
    expect((await errOf(confirm('zombuul')))?.message).toContain('Undo the Gossip’s step first');
  });

  it('a Zombuul whose death the Godfather’s kill faked', async () => {
    await dayOne(ZOMBUUL);
    await mark('moonchild');
    await dayAbility('gossip', 'gossip_true');
    await night();
    await choose('godfather', 'zombuul');
    await gossipKills('zombuul');
    expect(await alive('zombuul')).toBe(false);
    await undo('godfather');
    await stale();
  });

  it('a Fool whose one escape the Demon had used up', async () => {
    await dayOne(CAST.map(c => (c === 'sailor' ? 'fool' : c)));
    await dayAbility('gossip', 'gossip_true');
    await night();
    await choose('shabaloth', 'fool', 'assassin');
    await gossipKills('fool');
    expect(await alive('fool')).toBe(false);
    expect((await step('gossip'))!.outOfDate).toBe(false);
    await undo('shabaloth');
    await stale();
  });
});

it('the steps the Storyteller runs alone are no waking: the Chambermaid counts neither the Gossip nor the Grandmother', async () => {
  await dayOne();
  await dayAbility('gossip', 'gossip_true');
  await night();
  await choose('shabaloth', 'assassin', 'tealady');
  await confirm('gossip');
  await pick('chambermaid', 'gossip', 'grandmother');
  expect((await row('chambermaid'))!.info!.suggestion).toEqual({ type: 'number', number: 0 });
});

describe('the Goon', () => {
  // 11 players, 7/1/2/1.
  const WITH_GOON = ['sailor', 'courtier', 'gambler', 'exorcist', 'pacifist', 'devilsadvocate', 'chambermaid', 'professor', 'goon', 'assassin', 'shabaloth'];
  const side = async (who = 'goon') => (await db.query<{ a: string }>('select current_alignment as a from seats where id = $1', [id(who)])).rows[0].a;
  const setSide = (a: string) => db.query('update seats set current_alignment = $2 where id = $1', [id('goon'), a]);
  const changes = async () => (await db.query(
    `select from_character_id, to_character_id, from_alignment, to_alignment, cause::text as cause, source_character_id from role_changes where game_id = $1 order by phase, from_alignment::text`, [g.gameId])).rows;
  const turned = (from: string, to: string) =>
    ({ from_character_id: 'goon', to_character_id: 'goon', from_alignment: from, to_alignment: to, cause: 'ability', source_character_id: 'goon' });
  const drunkTonight = async () => (await db.query<{ player_id: string; source_character_id: string; ends_phase: string }>(
    `select player_id, source_character_id, ends_phase from status_effects where game_id = $1 and effect = 'drunk'`, [g.gameId])).rows;
  const byGoon = (who: string, until = 'D2') => ({ player_id: player(who), source_character_id: 'goon', ends_phase: until });
  const deaths = async (who: string) => (await step(who))!.prefill.deaths.map(d => d.seatId);
  beforeEach(async () => { await dayOne(WITH_GOON); await night(); });

  it('Review Focus 3: of two who choose it only the first is drunk, and it changes sides once', async () => {
    await answer('gambler', ['goon'], 'po');
    await pick('shabaloth', 'goon', 'professor');
    // The Gambler is good, so the Goon stays good: there is nothing to change. The wrong guess doesn't count.
    expect((await step('gambler'))!.prefill).toMatchObject({ outcome: 'poisoned_no_effect', deaths: [], roleChanges: [], effects: [{ seatId: id('gambler'), effect: 'drunk', endsPhase: 'D2' }] });
    await confirm('gambler');
    expect(await deaths('shabaloth')).toEqual([id('goon'), id('professor')]);
    expect(await drunkTonight()).toEqual([byGoon('gambler')]);

    // The Gambler chooses someone else: now the Demon was the first, so its step no longer holds.
    await confirm('shabaloth');
    await reopenPrompt(db, g.gameId, id('gambler'), 'dusk');
    await answer('gambler', ['professor'], 'professor');
    expect(await step('shabaloth')).toMatchObject({
      outOfDate: true, prefill: { outcome: 'poisoned_no_effect', deaths: [], roleChanges: [{ seatId: id('goon'), toCharacterId: 'goon', toAlignment: 'evil', alignmentOnly: true }] },
    });
    await confirm('shabaloth');
    expect([await side(), await alive('goon'), await alive('professor')]).toEqual(['evil', true, true]);
    expect(await changes()).toEqual([turned('good', 'evil')]);
    expect(await drunkTonight()).toEqual([byGoon('shabaloth')]);
    // A second one, evil or not, changes nothing more.
    await pick('assassin', 'goon');
    expect((await step('assassin'))!.prefill).toMatchObject({ deaths: [{ seatId: id('goon') }], roleChanges: [] });
    await confirm('assassin');
    expect(await changes()).toHaveLength(1);

    await undo('shabaloth');
    expect([await side(), (await changes()).length, (await drunkTonight()).length]).toEqual(['good', 0, 0]);
    expect((await step('assassin'))!.outOfDate).toBe(false);
  });

  it('a poisoned or dead one does nothing; a poisoned chooser still turns it', async () => {
    await pick('shabaloth', 'goon', 'professor');
    await poison('goon');
    expect(await deaths('shabaloth')).toEqual([id('goon'), id('professor')]);
    expect((await step('shabaloth'))!.prefill.roleChanges).toEqual([]);
    await poison('goon', null);
    await poison('shabaloth');
    await confirm('shabaloth');
    expect([await side(), await alive('goon')]).toEqual(['evil', true]);
    expect(await drunkTonight()).toEqual([byGoon('shabaloth')]);
    await undo('shabaloth');
    await poison('shabaloth', null);

    await mark('goon'); // Stands right after the Demon.
    await pick('assassin', 'goon');
    expect((await step('assassin'))!.prefill).toMatchObject({ deaths: [], roleChanges: [], effects: [{ effect: 'used' }] });
  });

  it('a Demon that picks several: those before the Goon die, the Goon and those after it live', async () => {
    await pick('shabaloth', 'professor', 'goon');
    expect(await step('shabaloth')).toMatchObject({
      prefill: { outcome: 'kill_succeeded', deaths: [{ seatId: id('professor') }], roleChanges: [{ toAlignment: 'evil' }] },
      survivors: [{ seatId: id('goon'), savedBy: null }],
    });
    await confirm('shabaloth');
    expect([await alive('professor'), await alive('goon'), await side()]).toEqual([false, true, 'evil']);
    expect((await step('shabaloth'))!.outOfDate).toBe(false);
  });

  it('the Assassin kills it all the same, and it turns evil before it dies', async () => {
    await pick('assassin', 'goon');
    expect((await step('assassin'))!.prefill).toMatchObject({ outcome: 'recorded', deaths: [{ seatId: id('goon'), unstoppable: true }], roleChanges: [{ toAlignment: 'evil' }] });
    await confirm('assassin');
    expect([await alive('goon'), await side()]).toEqual([false, 'evil']);
    expect((await step('assassin'))!.outOfDate).toBe(false);
    // Already poisoned, the Assassin kills nobody, but has chosen.
    await undo('assassin');
    await poison('assassin');
    expect((await step('assassin'))!.prefill).toMatchObject({ outcome: 'poisoned_no_effect', deaths: [], roleChanges: [{ toAlignment: 'evil' }] });
  });

  it('naming the Goon as a character chooses it: the Courtier is the drunk one, and the use is spent. Guessing it is no choice of it', async () => {
    await answer('courtier', [], 'goon');
    const made = (await step('courtier'))!.prefill;
    expect(made).toMatchObject({ outcome: 'poisoned_no_effect', effects: [{ seatId: id('courtier'), effect: 'used' }, { seatId: id('courtier'), effect: 'drunk', endsPhase: 'D2' }] });
    await confirm('courtier');
    await undo('courtier');
    await answer('gambler', ['professor'], 'goon');
    expect((await step('gambler'))!.prefill).toMatchObject({ outcome: 'recorded', deaths: [{ seatId: id('gambler') }], effects: [] });
  });

  it('a Chambermaid who chose it has a step for that, is drunk for what she learns, and it goes when she chooses again', async () => {
    await pick('chambermaid', 'sailor', 'professor');
    expect(await row('chambermaid')).toMatchObject({ step: null, worked: true });
    await reopenPrompt(db, g.gameId, id('chambermaid'), 'dusk');
    await setSide('evil');
    await pick('chambermaid', 'sailor', 'goon');
    expect(await row('chambermaid')).toMatchObject({ worked: false, step: { prefill: { outcome: 'poisoned_no_effect', roleChanges: [{ toAlignment: 'good' }] } } });
    await confirm('chambermaid');
    expect(await drunkTonight()).toEqual([byGoon('chambermaid')]);
    expect(await side()).toBe('good');
    await reopenPrompt(db, g.gameId, id('chambermaid'), 'dusk');
    expect([await side(), await drunkTonight()]).toEqual(['evil', []]);
    await pick('chambermaid', 'sailor', 'professor');
    expect((await row('chambermaid'))!.step).toBeNull();
  });

  it('an exorcised Demon chose nobody, and the decoy question chooses nobody', async () => {
    await mark('gambler'); // The Professor has someone to choose; the Goon has no question of its own.
    await pick('goon', 'sailor');
    await choose('exorcist', 'shabaloth');
    await pick('shabaloth', 'goon', 'sailor');
    expect((await step('shabaloth'))!.prefill).toMatchObject({ outcome: 'exorcised', effects: [], roleChanges: [] });
    await pick('assassin', 'goon');
    expect((await step('assassin'))!.prefill.roleChanges).toHaveLength(1);
  });

  it('steps confirmed and taken back out of order leave it on the side the first chooser says', async () => {
    await setSide('evil');
    await answer('gambler', ['goon'], 'po');
    await confirm('gambler');
    expect(await changes()).toEqual([turned('evil', 'good')]);
    // The Courtier, who comes first, is confirmed second.
    await answer('courtier', [], 'goon');
    await confirm('courtier');
    expect(await changes()).toEqual([turned('evil', 'good'), turned('good', 'good')]);
    expect((await step('gambler'))!.outOfDate).toBe(true);
    expect((await step('courtier'))!.outOfDate).toBe(false);
    await undo('gambler');
    expect([await side(), await changes()]).toEqual(['good', [turned('evil', 'good')]]);
    await undo('courtier');
    expect([await side(), await changes()]).toEqual(['evil', []]);
  });

  it('it learns its new side at dawn, on its own phone only; the chooser’s failed choice is saved as drunk', async () => {
    await choose('shabaloth', 'goon', 'professor');
    await dawn(db, g.gameId);
    expect(await revealNext(db, g.seatOf('goon'))).toEqual({ kind: 'info', text: 'You are on the evil team now. You are still the Goon.' });
    const others = await Promise.all(g.seats.filter(s => s.id !== id('goon')).map(s => revealNext(db, s)));
    expect(others.every(c => c?.kind === 'nothing')).toBe(true);
    const seen = JSON.stringify([await tableView(db, g.gameId), ...await Promise.all(g.seats.map(s => phoneView(db, s)))]);
    expect(seen).not.toMatch(/evil|goon/i);
    const { rows: [saved] } = await db.query(
      'select was_drunk, was_poisoned, ability_worked from night_actions where game_id = $1 and player_id = $2', [g.gameId, player('shabaloth')]);
    expect(saved).toEqual({ was_drunk: true, was_poisoned: false, ability_worked: false });
    // Staying on that side the next night is nothing new.
    await night();
    await choose('shabaloth', 'goon', 'professor');
    await dawn(db, g.gameId);
    expect(await revealNext(db, g.seatOf('goon'))).toMatchObject({ kind: 'nothing' });
    await endGame(db, g.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
    const { rows: [end] } = await db.query('select final_alignment from seats where game_id = $1 and player_id = $2', [g.gameId, player('goon')]);
    expect(end).toEqual({ final_alignment: 'evil' });
  });

  it('the Pukka: the poison fails, and last night’s player stays poisoned; the Po stops at the Goon', () => {
    const cast = ['goon', 'pukka', 'po', 'gossip', 'sailor', 'chambermaid'];
    const before = (who: string, effects: ActiveEffect[] = []): NightState => {
      const drunk: ActiveEffect = { seatId: who, effect: 'drunk', sourceSeatId: 'goon', sourceCharacterId: 'goon', needsLiveSource: true, needsHealthySource: true, endsPhase: 'D2' };
      return { ...state(cast), effects: [...effects, drunk], turn: { seatId: 'goon', effects: [drunk] } };
    };
    const poisoned: ActiveEffect = { seatId: 'gossip', effect: 'poisoned', sourceSeatId: 'pukka', sourceCharacterId: 'pukka', needsLiveSource: true, needsHealthySource: true, endsPhase: 'N2' };
    expect(act('pukka', before('pukka', [poisoned]), 'goon')).toMatchObject({ deaths: [], abilityWorked: false, effects: [{ seatId: 'gossip', effect: 'poisoned', endsPhase: 'N3' }] });
    const po = (...targets: string[]) => act('po', before('po'), ...targets).deaths.map(d => d.seatId);
    expect(po('gossip', 'goon', 'chambermaid')).toEqual(['gossip']);
    expect(po('gossip', 'chambermaid', 'goon')).toEqual(['gossip', 'chambermaid']);
    expect(po('goon', 'gossip', 'chambermaid')).toEqual([]);
  });
});

describe('the Lunatic', () => {
  // 12 players, 7/2/2/1.
  const withDemon = (demon: string) =>
    ['sailor', 'courtier', 'gambler', 'exorcist', 'pacifist', 'chambermaid', 'professor', 'goon', 'lunatic', 'devilsadvocate', 'assassin', demon];
  const name = (who: string) => g.seatOf(who).displayName;
  const told = async () => (await row('lunatic'))!.toldAtDawn;
  const order = async () => (await nightView(db, g.gameId)).rows.flatMap(r => (r.kind === 'character' ? [r.seatId] : []));
  const savedAction = async () => (await db.query(
    'select was_drunk, was_poisoned, ability_worked, outcome::text as outcome from night_actions where game_id = $1 and player_id = $2 order by phase desc limit 1',
    [g.gameId, player('lunatic')])).rows[0];

  it('has a place of its own in the night, whichever Demon they think they are; the Drunk keeps the shown character’s', async () => {
    db = await createTestDb();
    g = await startedGame(db, withDemon('po'), { scriptId: 'bad-moon-rising', drunkShown: 'pukka' });
    await openNight(db, g.gameId);
    expect((await order())[0]).toBe(id('lunatic')); // The Pukka comes ninth on the first night.
    await choose('lunatic', 'sailor'); // The Po is asked nothing on the first night.
    await dawn(db, g.gameId);
    expect(await revealNext(db, g.seatOf('po'))).toEqual({ kind: 'info', text: `The Lunatic chose ${name('sailor')} tonight.` });
    for (const s of g.seats) await revealNext(db, s);
    await night();
    const seats = await order();
    expect(seats.slice(seats.indexOf(id('devilsadvocate')), seats.indexOf(id('devilsadvocate')) + 3)).toEqual(['devilsadvocate', 'lunatic', 'exorcist'].map(id));
    expect(moduleFor('drunk').wakesAtOwnOrder).toBeUndefined();
  });

  it('is asked what the shown Demon is asked, and nothing comes of it; they are not drunk for that', async () => {
    await dayOne(withDemon('po'), 'shabaloth');
    await night();
    expect(await openPrompt(db, g.seatOf('lunatic'))).toMatchObject({ title: getCharacter('shabaloth').promptTitle, count: 2 });
    await pick('lunatic', 'sailor', 'professor');
    // The Demon reads the choice and answers, so they need no reminder at dawn.
    expect(await openPrompt(db, g.seatOf('po'))).toMatchObject({ header: `The Lunatic chose ${name('sailor')}, ${name('professor')}` });
    await pick('po', 'sailor');
    expect((await step('lunatic'))!.prefill).toEqual({ outcome: 'no_action', deaths: [], effects: [], revivals: [], roleChanges: [], infoFor: [] });
    await confirm('lunatic');
    await dawn(db, g.gameId);
    expect(await savedAction()).toEqual({ was_drunk: false, was_poisoned: false, ability_worked: false, outcome: 'no_action' });
    expect(await revealNext(db, g.seatOf('po'))).toMatchObject({ kind: 'nothing' });
    expect(await alive('professor')).toBe(true);
  });

  it('a Demon who is asked nothing tonight learns the choice at dawn, and nobody else does (ruling B23)', async () => {
    await dayOne(withDemon('zombuul'), 'po');
    await mark('pacifist'); // Someone died today, so the Zombuul does not wake.
    await night();
    await choose('exorcist', 'zombuul'); // An exorcised one learns it all the same.
    await pick('lunatic', 'professor');
    expect(await told()).toEqual([id('zombuul')]);
    expect((await step('lunatic'))!.confirmed).toBeNull(); // Their own choice: the Demon is told, confirmed or not.
    await dawn(db, g.gameId);
    const card = (...lines: string[]) => ({ kind: 'info', text: lines.join('\n\n') });
    expect(await revealNext(db, g.seatOf('zombuul'))).toEqual(
      card(`The Exorcist chose you tonight. They are ${name('exorcist')}.`, `The Lunatic chose ${name('professor')} tonight.`));
    for (const s of g.seats.filter(x => x.id !== id('zombuul'))) expect(JSON.stringify(await revealNext(db, s))).not.toContain('Lunatic');

    // Nobody died today: it is asked, so it reads the choice there and is told nothing more.
    await night();
    await pick('lunatic');
    expect(await openPrompt(db, g.seatOf('zombuul'))).toMatchObject({ header: 'The Lunatic chose nobody' });
    await pick('zombuul', 'sailor');
    expect(await told()).toEqual([]);
    await toDay();
    await mark('professor');
    await night();
    await choose('lunatic', 'sailor', 'gambler', 'goon');
    await undo('lunatic');
    await reopenPrompt(db, g.gameId, id('lunatic'), 'dusk');
    await choose('lunatic', 'sailor', 'gambler', 'courtier');
    await dawn(db, g.gameId);
    expect(await revealNext(db, g.seatOf('zombuul'))).toEqual(card(`The Lunatic chose ${['sailor', 'gambler', 'courtier'].map(name).join(', ')} tonight.`));
  });

  it('choosing nobody is told too; a dead Demon is told nothing', async () => {
    await dayOne(withDemon('zombuul'), 'po');
    await mark('pacifist');
    await night();
    await choose('lunatic');
    await dawn(db, g.gameId);
    expect(await revealNext(db, g.seatOf('zombuul'))).toEqual({ kind: 'info', text: 'The Lunatic chose nobody tonight.' });

    await dayOne(withDemon('po'), 'shabaloth');
    await mark('po');
    await night();
    await pick('lunatic', 'sailor', 'professor');
    expect(await told()).toEqual([]);
    await dawn(db, g.gameId);
    expect(await revealNext(db, g.seatOf('po'))).toMatchObject({ kind: 'nothing' });
  });

  it('the first to choose the Goon is drunk like anyone, and the Goon is on their side, good', async () => {
    await dayOne(withDemon('shabaloth'), 'po');
    await night();
    await pick('lunatic', 'goon');
    expect((await step('lunatic'))!.prefill).toMatchObject({ outcome: 'no_action', deaths: [], roleChanges: [], effects: [{ seatId: id('lunatic'), effect: 'drunk', endsPhase: 'D2' }] });
    await confirm('lunatic');
    await choose('shabaloth', 'goon', 'professor');
    expect([await alive('goon'), await alive('professor')]).toEqual([false, false]);
    await dawn(db, g.gameId);
    expect(await savedAction()).toMatchObject({ was_drunk: true, ability_worked: false });
  });
});
