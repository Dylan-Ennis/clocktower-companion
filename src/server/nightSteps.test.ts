import { dawnQuestion } from '@/app/st/[gameId]/dawnQuestion';
import { daySeatsOf } from '@/app/st/[gameId]/scarlet';
import { isHealthy } from '@/lib/characters/abilities/health';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { deathOutcome } from '@/lib/characters/abilities/deaths';
import { resolution } from '@/lib/characters/abilities/resolution';
import type { CharacterModule, PlannedDeath, StepResult } from '@/lib/characters/abilities/types';
import type { DaySeat } from '@/lib/rules/day';
import { daySeats, dayView, markDeath, recordMoonchildPick, undoDeath } from '@/server/day';
import type { Db } from '@/server/db';
import { dawn, openNight } from '@/server/night';
import { sendInfo, sentInfoFor } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, nightView, reopenPrompt, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { applyResolution, confirmStep, prefillKey, undoGenericStep, undoStep } from '@/server/steps';
import { stView } from '@/server/stView';
import { createTestDb } from '@/server/testDb';

// 7 players, 5/0/1/1.
const SEVEN = ['sailor', 'innkeeper', 'tealady', 'pacifist', 'fool', 'mastermind', 'zombuul'];
// 10 players, 7/0/2/1.
const TB_TEN = ['monk', 'ravenkeeper', 'soldier', 'mayor', 'empath', 'chef', 'washerwoman', 'poisoner', 'scarletwoman', 'imp'];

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
const submit = async (who: string, ...targets: string[]) => {
  const p = (await openPrompt(db, g.seatOf(who)))!;
  return submitPrompt(db, g.seatOf(who), { promptId: p.promptId, targetSeatIds: targets.map(id) });
};
const row = async (actingAs: string) =>
  (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === actingAs)!;
const prefill = async (who: string) => (await row(who)).step!.prefill;
const confirm = async (who: string, result?: StepResult) => confirmStep(db, g.gameId, { seatId: id(who), result: result ?? (await prefill(who)) });
const undo = (who: string) => undoGenericStep(db, g.gameId, id(who));
interface EffectRow {
  phase: string; player_id: string; effect: string; ends_phase: string | null;
  source_player_id: string | null; source_character_id: string | null; step_action_id: string | null;
}
const effects = async () =>
  (await db.query<EffectRow>(
    `select phase, player_id, effect::text as effect, ends_phase, source_player_id, source_character_id, step_action_id
     from status_effects where game_id = $1 order by phase, effect, player_id`, [g.gameId])).rows;
interface ActionRow { id: string; outcome: string | null; prefill_key: string | null; was_poisoned: boolean; was_drunk: boolean; ability_worked: boolean | null }
const action = async (who: string, phase = 'N2') =>
  (await db.query<ActionRow>(
    `select id, outcome::text as outcome, prefill_key, was_poisoned, was_drunk, ability_worked from night_actions
     where game_id = $1 and phase = $2 and player_id = $3`, [g.gameId, phase, player(who)])).rows[0];
const drunk = (who: string): StepResult =>
  ({ outcome: 'recorded', deaths: [], effects: [{ seatId: id(who), effect: 'drunk', endsPhase: 'D2' }], revivals: [], roleChanges: [], infoFor: [] });

const nightTwo = async (cast: string[], scriptId?: string) => {
  db = await createTestDb();
  g = await startedGame(db, cast, { scriptId });
  await openNight(db, g.gameId);
  await dawn(db, g.gameId);
  for (const s of g.seats) await revealNext(db, s);
  await openNight(db, g.gameId);
};

describe('prefillKey', () => {
  const base: StepResult = {
    outcome: 'recorded', deaths: [{ seatId: 'a', cause: 'ability' }, { seatId: 'b', cause: 'ability' }], effects: [], revivals: ['c', 'd'], roleChanges: [], infoFor: [],
  };
  it('does not depend on the order of lists or fields', () => {
    expect(prefillKey({ ...base, deaths: [{ cause: 'ability', seatId: 'b' }, { unstoppable: false, seatId: 'a', cause: 'ability' }], revivals: ['d', 'c'] })).toBe(prefillKey(base));
    const info = (draft: StepResult['infoFor'][number]['draft']) => prefillKey({ ...base, infoFor: [{ seatId: 'a', draft }] });
    expect(info({ type: 'character', characterId: 'x', playerSeatId: 's' })).toBe(info({ playerSeatId: 's', type: 'character', characterId: 'x' }));
  });
  it('changes with anything the result says', () => {
    const keys = [
      base, { ...base, outcome: 'blocked' }, { ...base, revivals: ['c'] },
      { ...base, deaths: [{ seatId: 'a', cause: 'ability' as const, unstoppable: true }] },
      { ...base, infoFor: [{ seatId: 'a', draft: { type: 'number' as const, number: 1 } }] },
    ].map(prefillKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('a Bad Moon Rising night', () => {
  beforeEach(() => nightTwo(SEVEN, 'bad-moon-rising'));

  it('has a step once the player has chosen, and never a kill box', async () => {
    expect(await row('sailor')).toMatchObject({ step: null, kill: null });
    await submit('sailor', 'fool');
    expect((await row('sailor')).step).toEqual({
      prefill: drunk('fool'), choices: [{ kind: 'pick_drunk', seatIds: [id('fool'), id('sailor')] }], confirmed: null, outOfDate: false, survivors: [],
    });
    await submit('zombuul', 'fool');
    expect(await row('zombuul')).toMatchObject({ step: { prefill: { outcome: 'blocked', blockedBy: 'fool' } }, kill: null });
  });

  it('confirming the Sailor writes one drunk row that lasts until dusk, and undo removes it', async () => {
    await submit('sailor', 'fool');
    await confirm('sailor');
    const a = await action('sailor');
    expect(a).toMatchObject({ outcome: 'recorded', ability_worked: true, prefill_key: prefillKey(drunk('fool')) });
    expect(await effects()).toEqual([{
      phase: 'N2', player_id: player('fool'), effect: 'drunk', ends_phase: 'D2',
      source_player_id: player('sailor'), source_character_id: 'sailor', step_action_id: a.id,
    }]);
    expect((await row('sailor')).step).toMatchObject({ confirmed: drunk('fool'), outOfDate: false });

    await undo('sailor');
    expect(await effects()).toEqual([]);
    expect(await action('sailor')).toMatchObject({ outcome: null, prefill_key: null, ability_worked: null });
    expect((await row('sailor')).step).toMatchObject({ confirmed: null, outOfDate: false });
    expect((await errOf(undo('sailor')))?.code).toBe('INVALID_STATE'); // nothing left to undo
  });

  it('the Storyteller may make the Sailor drunk instead; changing it again replaces the row', async () => {
    await submit('sailor', 'fool');
    await confirm('sailor', drunk('sailor'));
    expect((await effects()).map(e => e.player_id)).toEqual([player('sailor')]);
    expect((await row('sailor')).step).toMatchObject({ prefill: drunk('fool'), confirmed: drunk('sailor'), outOfDate: false });
    await confirm('sailor', drunk('fool'));
    expect((await effects()).map(e => e.player_id)).toEqual([player('fool')]);
  });

  it('refuses a result that is not the pre-fill or one of its choices', async () => {
    await submit('sailor', 'fool');
    const good = drunk('fool');
    const bad: StepResult[] = [
      drunk('tealady'),                                                        // not one of the two
      { ...good, effects: [] },                                                // something left out
      { ...good, effects: [...good.effects, ...drunk('sailor').effects] },     // both
      { ...good, effects: [{ seatId: id('fool'), effect: 'drunk', endsPhase: 'D9' }] },
      { ...good, outcome: 'poisoned_no_effect' },
      { ...good, deaths: [{ seatId: id('tealady'), cause: 'demon_kill' }] },
      { ...good, revivals: [id('fool')] },
      { ...good, roleChanges: [{ seatId: id('fool'), toCharacterId: 'po', toAlignment: 'evil' }] },
      { ...good, infoFor: [{ seatId: id('fool'), draft: { type: 'number', number: 1 } }] },
      { ...good, effects: [{ seatId: '00000000-0000-0000-0000-000000000000', effect: 'drunk', endsPhase: 'D2' }] }, // no such seat
    ];
    for (const result of bad) expect((await errOf(confirm('sailor', result)))?.code).toBe('INVALID_INPUT');
    expect(await effects()).toEqual([]);
    expect(await action('sailor')).toMatchObject({ outcome: null, prefill_key: null });
  });

  it('refuses a step that is not there to confirm', async () => {
    expect((await errOf(confirm('sailor', drunk('fool'))))?.code).toBe('INVALID_STATE'); // still choosing
    expect((await errOf(confirm('fool', drunk('fool'))))?.code).toBe('INVALID_STATE');   // no step tonight
    expect((await errOf(confirmStep(db, g.gameId, { seatId: 'nope', result: drunk('fool') })))?.code).toBe('NOT_FOUND');
    await dawn(db, g.gameId);
    expect((await errOf(confirm('sailor', drunk('fool'))))?.code).toBe('INVALID_STATE'); // by day
  });

  it('a screen that is behind cannot confirm what is no longer suggested', async () => {
    await submit('sailor', 'fool');
    const old = await prefill('sailor');
    await setPoisonOverride(db, g.gameId, id('sailor'), true);
    expect((await errOf(confirm('sailor', old)))?.code).toBe('INVALID_INPUT');
    await confirm('sailor');
    expect(await action('sailor')).toMatchObject({ outcome: 'poisoned_no_effect', ability_worked: false });
    expect(await effects()).toEqual([]);
  });

  it('two confirmations at the same moment leave one result', async () => {
    await submit('sailor', 'fool');
    await Promise.all([confirm('sailor', drunk('fool')), confirm('sailor', drunk('fool'))]);
    expect(await effects()).toHaveLength(1);
  });

  it('letting the player choose again takes the confirmed result back', async () => {
    await submit('sailor', 'fool');
    await confirm('sailor');
    await reopenPrompt(db, g.gameId, id('sailor'), 'dusk');
    expect(await effects()).toEqual([]);
    expect((await row('sailor')).step).toBeNull();
  });

  it('a Sailor drunk from night one is drunk by day and sober on night two', async () => {
    g = await startedGame(db, SEVEN, { scriptId: 'bad-moon-rising' });
    await openNight(db, g.gameId);
    await submit('sailor', 'sailor');
    await confirm('sailor');
    await dawn(db, g.gameId);
    expect((await effects()).map(e => [e.effect, e.ends_phase])).toEqual([['drunk', 'D1']]);
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
    await submit('sailor', 'fool');
    expect(await row('sailor')).toMatchObject({ worked: true, step: { prefill: { outcome: 'recorded' } } });
  });

  it('dawn records who was drunk when they acted, and adds no second row for a confirmed effect', async () => {
    await submit('sailor', 'innkeeper');
    await submit('innkeeper', 'fool', 'tealady');
    await confirm('sailor');
    await confirm('innkeeper');
    await dawn(db, g.gameId);
    expect(await action('sailor')).toMatchObject({ was_poisoned: false, was_drunk: false, ability_worked: true });
    expect(await action('innkeeper')).toMatchObject({ was_poisoned: false, was_drunk: true, ability_worked: false, outcome: 'poisoned_no_effect' });
    expect((await effects()).map(e => [e.effect, e.player_id])).toEqual([['drunk', player('innkeeper')]]);
  });

  it('the Innkeeper: two safe players and one drunk, the Storyteller’s pick', async () => {
    await submit('innkeeper', 'fool', 'innkeeper');
    const p = await prefill('innkeeper');
    const suggested = p.effects.find(e => e.effect === 'drunk')!.seatId;
    const other = suggested === id('fool') ? 'innkeeper' : 'fool';
    await confirm('innkeeper', { ...p, effects: p.effects.map(e => (e.effect === 'drunk' ? { ...e, seatId: id(other) } : e)) });
    const rows = await effects();
    expect(rows.filter(e => e.effect === 'safe').map(e => [e.player_id, e.ends_phase]).sort())
      .toEqual([[player('fool'), 'N2'], [player('innkeeper'), 'N2']].sort());
    expect(rows.filter(e => e.effect === 'drunk').map(e => [e.player_id, e.ends_phase])).toEqual([[player(other), 'D2']]);
    // A step never judges itself: whoever it made drunk, its own pre-fill stays the same.
    expect((await row('innkeeper')).step!.outOfDate).toBe(false);
  });

  describe('Review Focus 1: an earlier step changes after a later one was confirmed', () => {
    beforeEach(async () => {
      await submit('sailor', 'innkeeper');
      await submit('innkeeper', 'fool', 'tealady');
      await confirm('sailor');
      expect(await prefill('innkeeper')).toMatchObject({ outcome: 'poisoned_no_effect', effects: [] });
      await confirm('innkeeper');
    });

    it('undoing the Sailor marks the Innkeeper’s step, keeps what it saved, and stops dawn until it is confirmed again', async () => {
      const before = await action('innkeeper');
      await undo('sailor');
      expect((await row('innkeeper')).step)
        .toMatchObject({ outOfDate: true, confirmed: { outcome: 'poisoned_no_effect', effects: [] }, prefill: { outcome: 'recorded' } });
      expect(await action('innkeeper')).toEqual(before);
      expect(await errOf(dawn(db, g.gameId))).toMatchObject({ code: 'INVALID_STATE', message: 'Check the steps marked out of date' });

      await confirm('innkeeper');
      expect((await row('innkeeper')).step).toMatchObject({ outOfDate: false, confirmed: { outcome: 'recorded' } });
      expect(await effects()).toHaveLength(3);
      await dawn(db, g.gameId);
    });

    it('confirming the Sailor the other way does the same, and rows already written stay', async () => {
      await confirm('sailor', drunk('sailor'));
      await confirm('innkeeper');
      expect(await effects()).toHaveLength(4);
      await confirm('sailor', drunk('innkeeper'));
      expect((await row('innkeeper')).step).toMatchObject({ outOfDate: true, confirmed: { outcome: 'recorded' } });
      expect((await effects()).filter(e => e.source_character_id === 'innkeeper')).toHaveLength(3);
      expect((await errOf(dawn(db, g.gameId)))?.code).toBe('INVALID_STATE');
    });

    it('putting the earlier step back clears the mark by itself', async () => {
      await undo('sailor');
      await confirm('sailor');
      expect((await row('innkeeper')).step!.outOfDate).toBe(false);
      await dawn(db, g.gameId);
    });
  });

  it('a later step’s rows never reach back to an earlier step', async () => {
    await submit('sailor', 'fool');
    await submit('innkeeper', 'sailor', 'fool');
    const p = await prefill('innkeeper');
    await confirm('innkeeper', { ...p, effects: p.effects.map(e => (e.effect === 'drunk' ? { ...e, seatId: id('sailor') } : e)) });
    expect(await row('sailor')).toMatchObject({ worked: true, step: { prefill: { outcome: 'recorded' } } });
  });
});

describe('steps the Storyteller runs alone, and the other choices', () => {
  // The Tinker has a night order and no prompt. Its module is still a stub, so these tests lend it a step.
  const tinker = moduleFor('tinker');
  const CAST = ['sailor', 'innkeeper', 'tealady', 'pacifist', 'fool', 'tinker', 'mastermind', 'zombuul'];
  const behave = (resolve: CharacterModule['resolve']) => { tinker.resolve = resolve; };
  beforeEach(() => nightTwo(CAST, 'bad-moon-rising'));
  afterEach(() => { delete tinker.resolve; });
  const death = (seatId: string) => ({ seatId, cause: 'ability' as const, sourceCharacterId: 'tinker', sourceSeatId: id('tinker') });

  it('needs no choice from the player; confirming makes its action and undo removes it', async () => {
    behave(a => resolution('recorded', { deaths: [death(a.seatId)] }));
    expect((await row('tinker')).step).toMatchObject({ confirmed: null, prefill: { deaths: [{ seatId: id('tinker'), cause: 'ability' }] } });
    await confirm('tinker');
    expect(await action('tinker')).toMatchObject({ outcome: 'recorded' });
    expect(await row('tinker')).toMatchObject({
      submission: null, diedTonight: true, step: { outOfDate: false, confirmed: { deaths: [{ seatId: id('tinker'), cause: 'ability' }] } },
    });
    await undo('tinker');
    expect(await action('tinker')).toBeUndefined();
    expect((await db.query('select 1 from deaths where game_id = $1', [g.gameId])).rows).toEqual([]);
    const { rows: [seat] } = await db.query<{ is_alive: boolean }>('select is_alive from seats where id = $1', [id('tinker')]);
    expect(seat.is_alive).toBe(true);
  });

  it('pick_victim: the Storyteller says who of the listed players dies, or nobody', async () => {
    const victims = ['fool', 'pacifist'].map(w => ({ death: death(id(w)), effects: [] }));
    behave(() => resolution('recorded', { choices: [{ kind: 'pick_victim', victims }] }));
    const p = await prefill('tinker');
    const kills = (...who: string[]): StepResult => ({ ...p, deaths: who.map(w => ({ seatId: id(w), cause: 'ability' })) });
    for (const r of [kills('tealady'), kills('fool', 'pacifist')]) expect((await errOf(confirm('tinker', r)))?.code).toBe('INVALID_INPUT');
    await confirm('tinker', kills('pacifist'));
    const { rows } = await db.query('select player_id, caused_by_player_id, source_character_id from deaths where game_id = $1', [g.gameId]);
    expect(rows).toEqual([{ player_id: player('pacifist'), caused_by_player_id: player('tinker'), source_character_id: 'tinker' }]);
  });

  it('may_revive: any of the listed players, or nobody', async () => {
    await markDeath(db, g.gameId, id('fool'));
    await markDeath(db, g.gameId, id('pacifist'));
    behave(() => resolution('recorded', { choices: [{ kind: 'may_revive', seatIds: [id('fool'), id('pacifist')] }] }));
    const p = await prefill('tinker');
    for (const revivals of [[id('tealady')], [id('fool'), id('fool')]]) {
      expect((await errOf(confirm('tinker', { ...p, revivals })))?.code).toBe('INVALID_INPUT');
    }
    await confirm('tinker', { ...p, revivals: [id('fool')] });
    expect((await row('tinker')).step!.confirmed!.revivals).toEqual([id('fool')]);
    await confirm('tinker', p);
    expect((await db.query('select 1 from revivals where game_id = $1', [g.gameId])).rows).toEqual([]);
  });

  it('a player already marked dead by hand cannot die again in a step', async () => {
    behave(() => resolution('recorded', { deaths: [death(id('fool'))] }));
    await markDeath(db, g.gameId, id('fool'));
    expect(await errOf(confirm('tinker'))).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringContaining('already marked dead') });
    expect(await action('tinker')).toBeUndefined();
  });

  it('a saved effect that names no source character gets the step’s', async () => {
    behave(() => resolution('recorded', {
      effects: [{ seatId: id('fool'), effect: 'safe', sourceSeatId: id('tinker'), sourceCharacterId: null, needsLiveSource: false, endsPhase: 'N2' }],
    }));
    await confirm('tinker');
    expect(await effects()).toMatchObject([{ source_character_id: 'tinker', source_player_id: player('tinker') }]);
  });

  it('info for someone else waits for dawn, stays out of their own info, and goes with the step', async () => {
    const draft = { type: 'character' as const, characterId: 'sailor', playerSeatId: id('sailor') };
    behave(() => resolution('recorded', { infoFor: [{ seatId: id('fool'), draft }] }));
    await confirm('tinker');
    const infoRows = async () => (await db.query<{ player_id: string; shown_character_id: string; released: boolean; step_action_id: string }>(
      `select player_id, shown_character_id, released_at is not null as released, step_action_id from info_given
       where game_id = $1 and phase = 'N2' and info_type = 'character'`, [g.gameId])).rows;
    expect(await infoRows()).toEqual([{ player_id: player('fool'), shown_character_id: 'sailor', released: false, step_action_id: (await action('tinker')).id }]);
    expect((await row('tinker')).step).toMatchObject({ outOfDate: false, confirmed: { infoFor: [{ seatId: id('fool'), draft }] } });
    expect((await sentInfoFor(db, g.gameId, 'N2')).size).toBe(0);
    await undo('tinker');
    expect(await infoRows()).toEqual([]);
    await confirm('tinker');
    await dawn(db, g.gameId);
    expect((await infoRows()).map(r => r.released)).toEqual([true]);
    expect(await revealNext(db, g.seatOf('fool'))).toMatchObject({ kind: 'info', text: expect.stringContaining('Sailor') });
    expect(await revealNext(db, g.seatOf('fool'))).toBeNull();
  });
});

describe('a death that something stops', () => {
  beforeEach(() => nightTwo(SEVEN, 'bad-moon-rising'));
  const blockedBy = async (phase = 'N2') =>
    (await db.query<{ blocked_by_character_id: string | null }>(
      'select blocked_by_character_id from night_actions where game_id = $1 and phase = $2 and player_id = $3', [g.gameId, phase, player('zombuul')])).rows[0].blocked_by_character_id;
  const alive = async (who: string) => (await db.query<{ is_alive: boolean }>('select is_alive from seats where id = $1', [id(who)])).rows[0].is_alive;
  const used = () => ({ seatId: id('fool'), effect: 'used' as const, endsPhase: null });

  it('a Demon kill the Sailor survives saves who stopped it, and undo clears that', async () => {
    await submit('zombuul', 'sailor');
    expect(await prefill('zombuul')).toMatchObject({ outcome: 'blocked', blockedBy: 'sailor', deaths: [] });
    await confirm('zombuul');
    expect(await blockedBy()).toBe('sailor');
    expect(await alive('sailor')).toBe(true);
    expect((await row('zombuul')).step).toMatchObject({ outOfDate: false, confirmed: { outcome: 'blocked', blockedBy: 'sailor' } });
    await undo('zombuul');
    expect(await blockedBy()).toBeNull();
  });

  it('a kill that lands names nobody', async () => {
    await submit('zombuul', 'mastermind');
    await confirm('zombuul');
    expect(await blockedBy()).toBeNull();
    expect(await alive('mastermind')).toBe(false);
  });

  it('when something else stops it instead, the step is out of date, though nobody dies either way', async () => {
    // Seats in order: Sailor, Innkeeper, Tea Lady, Pacifist, … : the Tea Lady keeps the Pacifist too.
    await submit('innkeeper', 'pacifist', 'fool');
    await submit('zombuul', 'pacifist');
    await confirm('innkeeper', { ...(await prefill('innkeeper')), effects: [
      { seatId: id('pacifist'), effect: 'safe', endsPhase: 'N2' }, { seatId: id('fool'), effect: 'safe', endsPhase: 'N2' },
      { seatId: id('fool'), effect: 'drunk', endsPhase: 'D2' },
    ] });
    await confirm('zombuul');
    expect(await blockedBy()).toBe('innkeeper');
    await undo('innkeeper');
    expect((await row('zombuul')).step).toMatchObject({ outOfDate: true, prefill: { outcome: 'blocked', blockedBy: 'tealady' } });
  });

  it('the Fool’s use is part of what the Storyteller confirms, goes with the step, and counts the next night', async () => {
    await submit('zombuul', 'fool');
    const p = await prefill('zombuul');
    expect(p).toMatchObject({ outcome: 'blocked', blockedBy: 'fool', deaths: [], effects: [used()] });
    expect((await errOf(confirm('zombuul', { ...p, effects: [] })))?.code).toBe('INVALID_INPUT');
    await confirm('zombuul');
    const step = (await action('zombuul')).id;
    const fools = [{ effect: 'used', player_id: player('fool'), source_player_id: player('fool'), source_character_id: 'fool', ends_phase: null, step_action_id: step }];
    expect(await effects()).toMatchObject(fools);
    expect((await row('zombuul')).step!.outOfDate).toBe(false);
    await undo('zombuul');
    expect(await effects()).toEqual([]);
    await confirm('zombuul');

    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
    await submit('zombuul', 'fool');
    expect(await prefill('zombuul')).toMatchObject({ outcome: 'kill_succeeded', deaths: [{ seatId: id('fool') }], effects: [] });
    await confirm('zombuul');
    expect(await alive('fool')).toBe(false);
    expect(await effects()).toHaveLength(1);
  });

  it('a player already dead gets no second death row', async () => {
    await markDeath(db, g.gameId, id('mastermind'));
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
    await submit('zombuul', 'mastermind');
    expect(await prefill('zombuul')).toMatchObject({ outcome: 'recorded', deaths: [] });
    await confirm('zombuul');
    expect((await db.query('select 1 from deaths where game_id = $1', [g.gameId])).rows).toHaveLength(1);
    expect(await blockedBy('N3')).toBeNull();
  });
});

describe('what becomes of a step when its character dies or is drunk', () => {
  // 7 players, 5/0/1/1. The Zombuul acts before the Assassin.
  const CAST = ['sailor', 'innkeeper', 'pacifist', 'gossip', 'fool', 'assassin', 'zombuul'];
  beforeEach(() => nightTwo(CAST, 'bad-moon-rising'));
  const NOTHING: StepResult = { outcome: 'no_action', deaths: [], effects: [], revivals: [], roleChanges: [], infoFor: [] };

  it('an Assassin the Demon killed earlier tonight kills nobody and keeps nothing as used', async () => {
    await submit('zombuul', 'assassin');
    await submit('assassin', 'sailor');
    expect(await prefill('assassin')).toMatchObject({ deaths: [{ seatId: id('sailor'), unstoppable: true }], effects: [{ effect: 'used' }] });
    await confirm('zombuul');
    expect((await row('assassin')).step).toMatchObject({ prefill: NOTHING, choices: [] });
    await confirm('assassin');
    expect(await action('assassin')).toMatchObject({ outcome: 'no_action', ability_worked: false });
    expect(await effects()).toEqual([]);

    // Taking the Demon's kill back brings the Assassin's choice back, so the confirmed step is out of date.
    await undo('zombuul');
    expect((await row('assassin')).step).toMatchObject({ outOfDate: true, confirmed: NOTHING, prefill: { deaths: [{ seatId: id('sailor') }] } });
    expect((await errOf(dawn(db, g.gameId)))?.code).toBe('INVALID_STATE');
  });

  it('an Assassin marked dead by hand does not kill either, unless the character acts when dead', async () => {
    await submit('assassin', 'sailor');
    await markDeath(db, g.gameId, id('assassin'));
    expect(await prefill('assassin')).toEqual(NOTHING);
    const assassin = moduleFor('assassin');
    assassin.actsWhenDead = true;
    try {
      expect(await prefill('assassin')).toMatchObject({ deaths: [{ seatId: id('sailor') }] });
    } finally {
      delete assassin.actsWhenDead;
    }
  });

  const impaired = async () => (await dayView(db, g.gameId))!.impairedSeatIds;

  it('the Sailor’s target is sober for later steps and the next day once the Sailor is dead', async () => {
    // A true statement gives the Gossip a place in the night, after the Assassin.
    await db.query(`insert into day_abilities (game_id, phase, player_id, character_id, result) values ($1, 'D1', $2, 'gossip', 'gossip_true')`, [g.gameId, player('gossip')]);
    await submit('sailor', 'gossip');
    await confirm('sailor');
    expect(await row('gossip')).toMatchObject({ worked: false });
    await submit('assassin', 'sailor');
    await confirm('assassin');
    expect(await row('gossip')).toMatchObject({ worked: true });
    await dawn(db, g.gameId);
    expect(await impaired()).toEqual([]);
  });

  it('by day the target is drunk while the Sailor is sober, and sober from the moment the Sailor dies', async () => {
    await submit('sailor', 'gossip');
    await confirm('sailor');
    await dawn(db, g.gameId);
    expect(await impaired()).toEqual([id('gossip')]);
    await markDeath(db, g.gameId, id('sailor'));
    expect(await impaired()).toEqual([]);
  });

  it('the target’s drunkenness pauses while the Sailor is poisoned, and is back when they recover', async () => {
    await submit('sailor', 'innkeeper');
    await confirm('sailor');
    await dawn(db, g.gameId);
    expect(await impaired()).toEqual([id('innkeeper')]);
    const { rows: [poison] } = await db.query<{ id: string }>(
      `insert into status_effects (game_id, phase, player_id, effect, ends_phase) values ($1, 'D2', $2, 'poisoned', 'D2') returning id`, [g.gameId, player('sailor')]);
    expect(await impaired()).toEqual([id('sailor')]);
    await db.query('delete from status_effects where id = $1', [poison.id]);
    expect(await impaired()).toEqual([id('innkeeper')]);
  });

  it('the Storyteller’s screen works out the same healthy seats by day as the server', async () => {
    await submit('sailor', 'gossip');
    await confirm('sailor');
    await dawn(db, g.gameId);
    const view = await stView(db, g.gameId);
    const server = await daySeats(db, g.gameId, 2);
    const healthy = (seats: DaySeat[]) => seats.filter(s => isHealthy(s, s.effects)).map(s => s.seatId);
    expect(healthy(daySeatsOf(view))).toEqual(healthy(server));
    expect(healthy(server)).not.toContain(id('gossip'));
  });
});

describe('the choices of the once-per-game characters and the Exorcist', () => {
  // 10 players, 7/0/2/1.
  const CAST = ['gambler', 'courtier', 'professor', 'exorcist', 'chambermaid', 'sailor', 'fool', 'devilsadvocate', 'assassin', 'po'];
  const po = moduleFor('po');
  beforeEach(() => nightTwo(CAST, 'bad-moon-rising'));
  const pick = async (who: string, targets: string[], characterId?: string) =>
    submitPrompt(db, g.seatOf(who), { promptId: (await openPrompt(db, g.seatOf(who)))!.promptId, targetSeatIds: targets.map(id), characterId });
  const asked = async (who: string) => (await openPrompt(db, g.seatOf(who)))!.title;
  const DECOY = 'Pick the player you suspect most';
  const nextNight = async () => {
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
  };

  it('the Gambler: the guess reaches the step and the Storyteller’s screen', async () => {
    await pick('gambler', ['po'], 'shabaloth');
    expect(await row('gambler')).toMatchObject({ submission: { targetSeatIds: [id('po')], characterId: 'shabaloth' } });
    expect(await prefill('gambler')).toMatchObject({ outcome: 'recorded', deaths: [{ seatId: id('gambler'), cause: 'ability' }] });
  });

  it('a Courtier who chose gets the decoy from then on, and no step; one who chose nobody is asked again', async () => {
    await pick('courtier', []);
    expect(await prefill('courtier')).toMatchObject({ outcome: 'no_action', effects: [] });
    await confirm('courtier');
    await nextNight();
    await pick('courtier', [], 'po');
    await confirm('courtier');
    expect((await effects()).map(e => [e.effect, e.player_id, e.ends_phase]))
      .toEqual([['drunk', player('po'), 'D5'], ['used', player('courtier'), null]]);
    await nextNight();
    expect(await asked('courtier')).toBe(DECOY);
    expect(await row('courtier')).toMatchObject({ realPrompt: false, submission: null, step: null });
    expect(await row('po')).toMatchObject({ worked: false });
    expect((await errOf(confirm('courtier', drunk('po'))))?.code).toBe('INVALID_STATE');
  });

  it('a poisoned Assassin has used it all the same', async () => {
    await setPoisonOverride(db, g.gameId, id('assassin'), true);
    await pick('assassin', ['fool']);
    await confirm('assassin');
    await nextNight();
    expect(await asked('assassin')).toBe(DECOY);
  });

  it('the Professor brings a dead Townsfolk back at once; undo takes it back; and it frees their once-per-game ability', async () => {
    await pick('courtier', [], 'shabaloth');
    await confirm('courtier');
    await dawn(db, g.gameId);
    await markDeath(db, g.gameId, id('courtier'));
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
    await pick('professor', ['courtier']);
    const alive = async () => (await db.query<{ is_alive: boolean }>('select is_alive from seats where id = $1', [id('courtier')])).rows[0].is_alive;
    await confirm('professor');
    expect(await alive()).toBe(true);
    await undo('professor');
    expect(await alive()).toBe(false);
    await confirm('professor');
    await nextNight();
    expect(await asked('courtier')).toBe('Choose a character to make drunk (or skip)');
    expect(await asked('professor')).toBe(DECOY);
  });

  describe('a once-per-game choice still unconfirmed at dawn (ruling B21)', () => {
    const spent = async (who: string) => (await effects()).filter(e => e.player_id === player(who));
    const usedRow = async (who: string, phase: string): Promise<EffectRow> => ({
      phase, player_id: player(who), effect: 'used', ends_phase: null, source_player_id: player(who), source_character_id: who,
      step_action_id: (await action(who, phase)).id,
    });

    it('is spent, and nothing else of the step happens: a poisoned Assassin, a Courtier, a Professor', async () => {
      await dawn(db, g.gameId); // someone must be dead for the Professor
      await markDeath(db, g.gameId, id('fool'));
      for (const s of g.seats) await revealNext(db, s);
      await openNight(db, g.gameId);
      await setPoisonOverride(db, g.gameId, id('assassin'), true);
      await pick('assassin', ['sailor']);
      await pick('courtier', [], 'po');
      await pick('professor', ['fool']);
      await dawn(db, g.gameId);
      for (const who of ['assassin', 'courtier', 'professor']) {
        const own = (await spent(who)).filter(e => e.effect === 'used');
        expect(own).toEqual([await usedRow(who, 'N3')]);
        expect(await action(who, 'N3')).toMatchObject({ outcome: null, prefill_key: null });
      }
      expect((await effects()).map(e => e.effect).sort()).toEqual(['poisoned', 'used', 'used', 'used']);
      const { rows } = await db.query<{ id: string }>('select id from seats where game_id = $1 and not is_alive', [g.gameId]);
      expect(rows).toEqual([{ id: id('fool') }]);
      for (const s of g.seats) await revealNext(db, s);
      await openNight(db, g.gameId);
      for (const who of ['assassin', 'courtier', 'professor']) expect(await asked(who)).toBe(DECOY);
    });

    it('is spent by a Courtier who named a character not in play', async () => {
      await pick('courtier', [], 'shabaloth');
      await nextNight();
      expect(await effects()).toEqual([await usedRow('courtier', 'N2')]);
      expect(await asked('courtier')).toBe(DECOY);
    });

    it('choosing nobody spends nothing, and a confirmed step is spent once', async () => {
      await pick('courtier', []);
      await pick('assassin', ['sailor']);
      await confirm('assassin');
      await nextNight();
      expect(await spent('courtier')).toEqual([]);
      expect(await spent('assassin')).toHaveLength(1);
      expect(await asked('courtier')).not.toBe(DECOY);
    });

    it('an unconfirmed kill does not spend the ability of the player it would have hit', async () => {
      await pick('po', ['fool']);
      expect((await prefill('po')).effects).toEqual([{ seatId: id('fool'), effect: 'used', endsPhase: null }]);
      await dawn(db, g.gameId);
      expect(await spent('fool')).toEqual([]);
    });
  });

  describe('an exorcised Demon (ruling B2)', () => {
    // The Po is lent a step that kills its picks and, like the Pukka, has a death left from last night.
    const own = po.resolve;
    afterEach(() => { po.resolve = own; });
    const seen: unknown[] = [];
    beforeEach(() => {
      seen.length = 0;
      po.resolve = (action, state) => {
        seen.push(action);
        const death = (seatId: string): PlannedDeath => ({ seatId, cause: 'demon_kill', sourceCharacterId: 'po', sourceSeatId: action.seatId });
        return resolution('kill_succeeded', { deaths: [...action.targetSeatIds, id('gambler')].filter(x => deathOutcome(death(x), state).lands).map(death) });
      };
    });

    it('its picks are gone, its earlier work still lands, and the outcome says exorcised', async () => {
      await pick('po', ['fool']);
      await pick('exorcist', ['po']);
      expect((await prefill('po')).deaths).toHaveLength(1);
      expect(await prefill('po')).toMatchObject({ outcome: 'kill_succeeded' }); // not confirmed yet
      await confirm('exorcist');
      expect(await prefill('po')).toMatchObject({ outcome: 'exorcised', deaths: [{ seatId: id('gambler') }] });
      expect(seen.at(-1)).toMatchObject({ seatId: id('po'), actingAs: 'po', targetSeatIds: [], targetCharacterId: null });
      await confirm('po');
      expect(await action('po')).toMatchObject({ outcome: 'exorcised', ability_worked: false });
      expect((await row('po')).submission).toMatchObject({ targetSeatIds: [id('fool')] }); // what they chose stays on record
    });

    it('is over the next night, and a step confirmed before the exorcism goes out of date', async () => {
      await pick('po', ['fool']);
      await confirm('po');
      await pick('exorcist', ['po']);
      await confirm('exorcist');
      expect((await row('po')).step).toMatchObject({ outOfDate: true, prefill: { outcome: 'exorcised' } });
      await confirm('po');
      await nextNight();
      await pick('po', ['sailor']);
      expect(await prefill('po')).toMatchObject({ outcome: 'kill_succeeded' });
    });

    it('a Demon dead before its step does nothing at all', async () => {
      await pick('po', ['fool']);
      await pick('exorcist', ['po']);
      await confirm('exorcist');
      await db.query(`insert into deaths (game_id, phase, player_id, cause, source_character_id, step_action_id) values ($1, 'N2', $2, 'ability', 'exorcist', $3)`,
        [g.gameId, player('po'), (await action('exorcist')).id]);
      expect(await prefill('po')).toMatchObject({ outcome: 'no_action', deaths: [] });
    });

    it('learns at dawn who exorcised it, and nothing before', async () => {
      await pick('exorcist', ['po']);
      await confirm('exorcist');
      expect(await revealNext(db, g.seatOf('po'))).toBeNull();
      await dawn(db, g.gameId);
      expect(await revealNext(db, g.seatOf('po'))).toEqual({ kind: 'info', text: 'The Exorcist chose you tonight. They are P4.' });
      expect(await revealNext(db, g.seatOf('fool'))).toEqual({ kind: 'nothing', text: 'Nothing new for you tonight.' });
    });
  });
});

describe('the Demons, night after night', () => {
  const nextNight = async () => {
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
  };
  const alive = async (who: string) => (await db.query<{ is_alive: boolean }>('select is_alive from seats where id = $1', [id(who)])).rows[0].is_alive;
  const deathsIn = async (phase: string) =>
    (await db.query<{ player_id: string }>('select player_id from deaths where game_id = $1 and phase = $2 order by created_at', [g.gameId, phase])).rows.map(d => d.player_id);
  // 10 players, 7/0/2/1.
  const castWith = (demon: string) => ['innkeeper', 'courtier', 'professor', 'exorcist', 'chambermaid', 'gossip', 'fool', 'mastermind', 'assassin', demon];

  describe('the Pukka', () => {
    beforeEach(async () => {
      db = await createTestDb();
      g = await startedGame(db, castWith('pukka'), { scriptId: 'bad-moon-rising' });
      await openNight(db, g.gameId);
      await submit('pukka', 'fool');
      await confirm('pukka');
    });

    it('poisons from night 1 through the next day, and kills the next night: a poisoned Fool gets no help', async () => {
      expect(await effects()).toMatchObject([{ effect: 'poisoned', player_id: player('fool'), ends_phase: 'N2', source_character_id: 'pukka' }]);
      expect(await deathsIn('N1')).toEqual([]);
      await dawn(db, g.gameId);
      expect((await dayView(db, g.gameId))!.impairedSeatIds).toEqual([id('fool')]);
      for (const s of g.seats) await revealNext(db, s);
      await openNight(db, g.gameId);
      await submit('pukka', 'gossip');
      await confirm('pukka');
      expect(await deathsIn('N2')).toEqual([player('fool')]);
      await dawn(db, g.gameId);
      expect((await dayView(db, g.gameId))!.impairedSeatIds).toEqual([id('gossip')]);
    });

    it('Review Focus 3: a victim the Innkeeper keeps safe lives, healthy for the rest of the night and after', async () => {
      await nextNight();
      await submit('innkeeper', 'fool', 'gossip');
      const p = await prefill('innkeeper');
      await confirm('innkeeper', { ...p, effects: p.effects.map(e => (e.effect === 'drunk' ? { ...e, seatId: id('gossip') } : e)) });
      await submit('pukka', 'chambermaid');
      expect(await prefill('pukka')).toMatchObject({ outcome: 'blocked', blockedBy: 'innkeeper', deaths: [] });
      await confirm('pukka');
      expect((await row('pukka')).step!.outOfDate).toBe(false);
      await nextNight();
      expect(await alive('fool')).toBe(true);
      await submit('pukka', 'fool'); // and the old poison is not still waiting for them
      expect((await prefill('pukka')).deaths).toEqual([{ seatId: id('chambermaid'), cause: 'demon_kill' }]);
    });

    it('drunk on the night of the death: nobody dies, the victim is healthy meanwhile, and dies once the Pukka is sober', async () => {
      await nextNight();
      await setPoisonOverride(db, g.gameId, id('pukka'), true);
      await submit('pukka', 'gossip');
      expect(await prefill('pukka')).toMatchObject({ outcome: 'poisoned_no_effect', deaths: [], effects: [{ seatId: id('fool'), effect: 'poisoned', endsPhase: 'N3' }] });
      await confirm('pukka');
      await dawn(db, g.gameId);
      expect((await dayView(db, g.gameId))!.impairedSeatIds).toEqual([id('pukka')]);
      for (const s of g.seats) await revealNext(db, s);
      await openNight(db, g.gameId);
      await submit('pukka', 'chambermaid');
      expect((await prefill('pukka')).deaths).toEqual([{ seatId: id('fool'), cause: 'demon_kill' }]);
    });

    describe('while its choice is still open (ruling B24)', () => {
      beforeEach(nextNight);
      const ownActions = async () => (await db.query<{ target_1_id: string | null }>(
        `select target_1_id from night_actions where game_id = $1 and phase = 'N2' and player_id = $2`, [g.gameId, player('pukka')])).rows.map(a => a.target_1_id);
      const waitsFor = async (who: string) => (await nightView(db, g.gameId)).progress.waitingOnSeatIds.includes(id(who));

      it('last night’s victim can be confirmed dead without it, once, and the poison is over', async () => {
        expect(await row('pukka')).toMatchObject({ realPrompt: true, submission: null, step: { confirmed: null, prefill: { outcome: 'kill_succeeded', effects: [], deaths: [{ seatId: id('fool') }] } } });
        await confirm('pukka');
        expect(await row('pukka')).toMatchObject({ submission: null, step: { outOfDate: false, confirmed: { deaths: [{ seatId: id('fool') }] } } });
        expect(await waitsFor('pukka')).toBe(true);
        expect((await openPrompt(db, g.seatOf('pukka')))!.title).not.toBe('Pick the player you suspect most');
        await dawn(db, g.gameId);
        expect(await deathsIn('N2')).toEqual([player('fool')]);
        expect((await dayView(db, g.gameId))!.impairedSeatIds).toEqual([]);
        for (const s of g.seats) await revealNext(db, s);
        await openNight(db, g.gameId);
        expect((await row('pukka')).step).toBeNull(); // nobody left to die
      });

      it('an answer after that makes it out of date; confirmed again: one death, and the new poison', async () => {
        await confirm('pukka');
        await submit('pukka', 'gossip');
        expect(await row('pukka')).toMatchObject({ submission: { targetSeatIds: [id('gossip')] }, step: { outOfDate: true } });
        expect(await waitsFor('pukka')).toBe(false);
        expect(await errOf(dawn(db, g.gameId))).toMatchObject({ code: 'INVALID_STATE' });
        await confirm('pukka');
        expect((await row('pukka')).step!.outOfDate).toBe(false);
        expect(await deathsIn('N2')).toEqual([player('fool')]);
        expect(await ownActions()).toEqual([player('gossip')]);
        await dawn(db, g.gameId);
        expect((await dayView(db, g.gameId))!.impairedSeatIds).toEqual([id('gossip')]);
      });

      it('undone before an answer, nothing stays behind and it is offered again', async () => {
        await confirm('pukka');
        await undo('pukka');
        expect(await ownActions()).toEqual([]);
        expect(await alive('fool')).toBe(true);
        expect((await row('pukka')).step).toMatchObject({ confirmed: null, prefill: { deaths: [{ seatId: id('fool') }] } });
        await submit('pukka', 'gossip');
        await confirm('pukka');
        expect(await deathsIn('N2')).toEqual([player('fool')]);
      });

      it('exorcised, an answer changes nothing, so the confirmed step stands', async () => {
        await submit('exorcist', 'pukka');
        await confirm('exorcist');
        await confirm('pukka');
        await submit('pukka', 'gossip');
        expect(await row('pukka')).toMatchObject({ submission: { targetSeatIds: [id('gossip')] }, step: { outOfDate: false, confirmed: { outcome: 'exorcised' } } });
        expect(await ownActions()).toEqual([player('gossip')]);
      });

      it('unconfirmed at dawn: the question to the Storyteller names who is due to die', async () => {
        const nameOf = (seatId: string) => g.seats.find(s => s.id === seatId)!.displayName;
        const name = nameOf(id('fool'));
        expect(dawnQuestion(await nightView(db, g.gameId), nameOf)).toContain(`1 step is not confirmed: ${name} is due to die`);
        await confirm('pukka');
        expect(dawnQuestion(await nightView(db, g.gameId), nameOf)).not.toContain('due to die');
      });
    });

    it('a Pukka executed by day takes its poison with it', async () => {
      await dawn(db, g.gameId);
      await markDeath(db, g.gameId, id('pukka'));
      expect((await dayView(db, g.gameId))!.impairedSeatIds).toEqual([]);
    });

    it('exorcised: last night’s victim still dies, nobody new is poisoned', async () => {
      await nextNight();
      await submit('exorcist', 'pukka');
      await confirm('exorcist');
      await submit('pukka', 'gossip');
      expect(await prefill('pukka')).toMatchObject({ outcome: 'exorcised', effects: [], deaths: [{ seatId: id('fool') }] });
      await confirm('pukka');
      await nextNight();
      await submit('pukka', 'innkeeper');
      expect(await prefill('pukka')).toMatchObject({ outcome: 'recorded', deaths: [] });
    });
  });

  it('a Demon with nothing left from last night gets no step until it has chosen', async () => {
    for (const demon of ['pukka', 'shabaloth']) {
      await nightTwo(castWith(demon), 'bad-moon-rising'); // nobody chosen on night 1
      expect((await row(demon)).step).toBeNull();
      expect(await errOf(confirm(demon, drunk('fool')))).toMatchObject({ message: 'Wait for this player to choose' });
    }
  });

  describe('the Shabaloth', () => {
    beforeEach(() => nightTwo(castWith('shabaloth').map(c => c === 'fool' ? 'gambler' : c), 'bad-moon-rising'));
    const bring = async (...who: string[]) => confirm('shabaloth', { ...(await prefill('shabaloth')), revivals: who.map(id) });

    it('records reviving and killing the same target in one turn and undoes both together', async () => {
      await submit('shabaloth', 'gossip', 'courtier');
      await confirm('shabaloth');
      await nextNight();
      await submit('shabaloth', 'gossip', 'chambermaid');
      const result = (await row('shabaloth')).step?.revivalPreviews?.[id('gossip')]?.result;
      expect(result).toMatchObject({
        revivals: [id('gossip')], deaths: [{ seatId: id('gossip') }, { seatId: id('chambermaid') }],
      });
      await confirm('shabaloth', result);
      expect(await deathsIn('N3')).toEqual([player('gossip'), player('chambermaid')]);
      expect([await alive('gossip'), await alive('chambermaid')]).toEqual([false, false]);
      await undo('shabaloth');
      expect(await deathsIn('N3')).toEqual([]);
      expect([await alive('gossip'), await alive('chambermaid')]).toEqual([false, true]);
      await confirm('shabaloth', result);
      await dawn(db, g.gameId);
      expect((await dayView(db, g.gameId))!.diedLastNightSeatIds).toEqual([id('chambermaid')]);
    });

    it('kills two, and the next night may bring one of them back, with their ability as new', async () => {
      const p = (await openPrompt(db, g.seatOf('courtier')))!;
      await submitPrompt(db, g.seatOf('courtier'), { promptId: p.promptId, targetSeatIds: [], characterId: 'sailor' });
      await confirm('courtier');
      await submit('shabaloth', 'courtier', 'gossip');
      await confirm('shabaloth');
      expect(await deathsIn('N2')).toEqual([player('courtier'), player('gossip')]);
      await nextNight();
      await submit('shabaloth', 'chambermaid', 'innkeeper');
      expect((await row('shabaloth')).step).toMatchObject({
        prefill: { revivals: [], deaths: [{ seatId: id('chambermaid') }, { seatId: id('innkeeper') }] },
        choices: [{ kind: 'may_revive', seatIds: [id('courtier'), id('gossip')], atMost: 1 }],
      });
      expect((await errOf(bring('courtier', 'gossip')))?.code).toBe('INVALID_INPUT');
      await bring('courtier');
      expect([await alive('courtier'), await alive('gossip'), await alive('chambermaid')]).toEqual([true, false, false]);
      expect(await openPrompt(db, g.seatOf('courtier'))).toMatchObject({ title: 'Pick the player you suspect most' });
      await undo('shabaloth');
      expect([await alive('courtier'), await alive('chambermaid')]).toEqual([false, true]);
      await bring('courtier');
      await nextNight();
      expect((await openPrompt(db, g.seatOf('courtier')))!.chooseCharacter).toBe(true); // asked again: the use is theirs once more
      await submit('shabaloth', 'professor', 'exorcist');
      expect((await row('shabaloth')).step!.choices).toEqual([{ kind: 'may_revive', seatIds: [id('chambermaid'), id('innkeeper')], atMost: 1 }]);
    });

    it.each(['shabaloth', 'professor'])('wakes a Chambermaid revived by the %s before her turn', async source => {
      await submit('shabaloth', 'chambermaid', 'courtier');
      await confirm('shabaloth');
      await nextNight();
      const playerSeat = g.seatOf('chambermaid');
      const decoy = (await openPrompt(db, playerSeat))!;
      expect(decoy.title).toBe('Pick the player you suspect most');
      await submit('chambermaid', 'gossip');

      const revive = source === 'shabaloth'
        ? async () => bring('chambermaid')
        : async () => confirm('professor');
      if (source === 'shabaloth') await submit(source, 'exorcist', 'innkeeper');
      else await submit(source, 'chambermaid');

      await revive();
      const prompt = await openPrompt(db, playerSeat);
      expect(prompt).toMatchObject({ count: 2, targets: 'alive', allowSelf: false });
      expect(prompt!.promptId).not.toBe(decoy.promptId);
      expect(await row('chambermaid')).toMatchObject({ realPrompt: true, submission: null });
      expect((await nightView(db, g.gameId)).progress.waitingOnSeatIds).toContain(id('chambermaid'));
      expect((await openPrompt(db, g.seatOf('gossip')))!.players.find(p => p.seatId === id('chambermaid'))?.alive).toBe(false);

      await undo(source);
      expect(await openPrompt(db, playerSeat)).toBeNull(); // the decoy was already answered
      expect(await errOf(submitPrompt(db, playerSeat, {
        promptId: prompt!.promptId, targetSeatIds: [id('gossip'), id('assassin')],
      }))).toMatchObject({ code: 'PROMPT_CLOSED' });

      await revive();
      await submit('chambermaid', 'gossip', 'assassin');
      expect(await row('chambermaid')).toMatchObject({ realPrompt: true, submission: { targetSeatIds: [id('gossip'), id('assassin')] } });
      await dawn(db, g.gameId);
      expect(await action('chambermaid', 'N3')).toMatchObject({ ability_worked: true });
      expect(await revealNext(db, playerSeat)).toEqual({ kind: 'info', text: '1 of the 2 players you chose woke tonight because of their own ability.' });
    });

    it('withdraws the revived player’s answer and unreleased info when the revival choice is reopened', async () => {
      const chambermaid = g.seatOf('chambermaid');
      await submit('shabaloth', 'chambermaid', 'courtier');
      await confirm('shabaloth');
      await nextNight();
      await submit('professor', 'chambermaid');
      expect((await confirm('professor')).ring).toContain(chambermaid.channelKey);
      await submit('chambermaid', 'gossip', 'assassin');
      await sendInfo(db, g.gameId, id('chambermaid'), { draft: { type: 'number', number: 1 } });

      expect((await reopenPrompt(db, g.gameId, id('professor'), 'dusk')).ring).toContain(chambermaid.channelKey);
      expect(await openPrompt(db, chambermaid)).toMatchObject({ title: 'Pick the player you suspect most' });
      expect(await action('chambermaid', 'N3')).toBeUndefined();
      expect((await sentInfoFor(db, g.gameId, 'N3')).has(id('chambermaid'))).toBe(false);
    });

    it('gives a player their question and answer if they die and come back again before their turn', async () => {
      await submit('shabaloth', 'chambermaid', 'courtier');
      await confirm('shabaloth');
      await nextNight();
      await submit('shabaloth', 'gossip', 'innkeeper');
      await bring('chambermaid');
      await submit('assassin', 'chambermaid');
      await confirm('assassin');
      const chambermaid = g.seatOf('chambermaid');
      expect(await openPrompt(db, chambermaid)).toMatchObject({ title: 'Pick the player you suspect most' });

      await submit('professor', 'chambermaid');
      await confirm('professor');
      await submit('chambermaid', 'assassin', 'professor');
      const answer = { type: 'number', number: 2 } as const;
      expect(await row('chambermaid')).toMatchObject({ info: { suggestion: answer } });
      await sendInfo(db, g.gameId, id('chambermaid'), { draft: answer });
      await dawn(db, g.gameId);
      expect(await revealNext(db, chambermaid)).toEqual({ kind: 'info', text: '2 of the 2 players you chose woke tonight because of their own ability.' });
    });

    it('undoing an earlier death makes the Shabaloth’s saved revival out of date', async () => {
      await submit('innkeeper', 'gambler', 'gossip');
      await confirm('innkeeper');
      await submit('shabaloth', 'gambler', 'gossip');
      await confirm('shabaloth');
      expect(await deathsIn('N2')).toEqual([]);

      await nextNight();
      const prompt = (await openPrompt(db, g.seatOf('gambler')))!;
      await submitPrompt(db, g.seatOf('gambler'), { promptId: prompt.promptId, targetSeatIds: [id('shabaloth')], characterId: 'po' });
      await confirm('gambler');
      expect(await alive('gambler')).toBe(false);
      await submit('shabaloth', 'courtier', 'chambermaid');
      expect((await row('shabaloth')).step!.choices).toEqual([{ kind: 'may_revive', seatIds: [id('gambler')], atMost: 1 }]);
      await bring('gambler');
      const before = (await row('shabaloth')).step!;
      expect(before).toMatchObject({ outOfDate: false, confirmed: { revivals: [id('gambler')] } });
      const savedAction = await action('shabaloth', 'N3');

      await undo('gambler');
      expect((await row('shabaloth')).step).toMatchObject({ choices: [], prefill: before.prefill, confirmed: before.confirmed, outOfDate: true });
      expect(await action('shabaloth', 'N3')).toEqual(savedAction);
      expect(await errOf(dawn(db, g.gameId))).toMatchObject({ code: 'INVALID_STATE', message: 'Check the steps marked out of date' });

      await confirm('shabaloth');
      expect((await row('shabaloth')).step).toMatchObject({ outOfDate: false, confirmed: { revivals: [] } });
      expect(await alive('gambler')).toBe(true);
      await dawn(db, g.gameId);
    });

    it('what it chose while exorcised or poisoned brings nobody back', async () => {
      await submit('exorcist', 'shabaloth');
      await confirm('exorcist');
      await submit('shabaloth', 'gossip', 'courtier');
      await confirm('shabaloth');
      await dawn(db, g.gameId);
      await markDeath(db, g.gameId, id('gossip'));
      for (const s of g.seats) await revealNext(db, s);
      await openNight(db, g.gameId);
      await setPoisonOverride(db, g.gameId, id('shabaloth'), true);
      await submit('shabaloth', 'courtier', 'professor');
      await setPoisonOverride(db, g.gameId, id('shabaloth'), null);
      expect((await row('shabaloth')).step!.choices).toEqual([]);
      await setPoisonOverride(db, g.gameId, id('shabaloth'), true);
      await confirm('shabaloth');
      await dawn(db, g.gameId);
      await markDeath(db, g.gameId, id('courtier'));
      for (const s of g.seats) await revealNext(db, s);
      await openNight(db, g.gameId);
      await submit('shabaloth', 'professor', 'innkeeper');
      expect((await row('shabaloth')).step!.choices).toEqual([]);
    });
  });

  it('lets a revived Tea Lady protect both neighbors before the Shabaloth attacks', async () => {
    const cast = ['innkeeper', 'tealady', 'chambermaid', 'exorcist', 'courtier', 'gossip', 'professor', 'mastermind', 'assassin', 'shabaloth'];
    await nightTwo(cast, 'bad-moon-rising');
    await submit('shabaloth', 'tealady', 'gossip');
    await confirm('shabaloth');
    expect(await deathsIn('N2')).toEqual([player('tealady'), player('gossip')]);
    await nextNight();
    await submit('shabaloth', 'chambermaid', 'innkeeper');
    const noRevival = await prefill('shabaloth');
    expect(noRevival.deaths).toEqual([
      { seatId: id('chambermaid'), cause: 'demon_kill' }, { seatId: id('innkeeper'), cause: 'demon_kill' },
    ]);

    const withRevival = { ...noRevival, outcome: 'blocked', blockedBy: 'tealady', deaths: [], revivals: [id('tealady')] };
    expect(await row('shabaloth')).toMatchObject({ step: { revivalPreviews: { [id('tealady')]: { result: withRevival } } } });
    await confirm('shabaloth', withRevival);
    expect(await deathsIn('N3')).toEqual([]);
    expect(await row('shabaloth')).toMatchObject({ step: { confirmed: withRevival, outOfDate: false } });
    expect([await alive('tealady'), await alive('chambermaid'), await alive('innkeeper')]).toEqual([true, true, true]);
    expect(await errOf(confirm('shabaloth', { ...noRevival, revivals: [id('tealady')] }))).toMatchObject({ code: 'INVALID_INPUT' });

    await setPoisonOverride(db, g.gameId, id('tealady'), true);
    expect(await row('shabaloth')).toMatchObject({ step: { outOfDate: true } });
    await confirm('shabaloth', { ...noRevival, revivals: [id('tealady')] });
    expect(await deathsIn('N3')).toEqual([player('chambermaid'), player('innkeeper')]);
  });

  it('keeps a regurgitated and re-killed Moonchild out of the dawn announcements and choices', async () => {
    const cast = ['gossip', 'sailor', 'professor', 'innkeeper', 'pacifist', 'moonchild', 'assassin', 'shabaloth'];
    await nightTwo(cast, 'bad-moon-rising');
    await submit('shabaloth', 'moonchild', 'gossip');
    await confirm('shabaloth');
    await dawn(db, g.gameId);
    const moonchild = id('moonchild');
    await recordMoonchildPick(db, g.gameId, moonchild, id('shabaloth'));
    for (const seat of g.seats) await revealNext(db, seat);
    await openNight(db, g.gameId);

    await submit('shabaloth', 'moonchild', 'pacifist');
    const repeat = (await row('shabaloth')).step!.revivalPreviews![moonchild].result;
    await confirm('shabaloth', repeat);
    await dawn(db, g.gameId);
    expect(await dayView(db, g.gameId)).toMatchObject({ diedLastNightSeatIds: [id('pacifist')], moonchildPicks: [] });
    await expect(recordMoonchildPick(db, g.gameId, moonchild, id('sailor'))).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('the Po: nobody one night, three the next', async () => {
    await nightTwo(castWith('po'), 'bad-moon-rising');
    await submit('po');
    expect(await prefill('po')).toMatchObject({ outcome: 'no_action', deaths: [] });
    await confirm('po');
    await nextNight();
    await submit('po', 'gossip', 'innkeeper', 'chambermaid');
    await confirm('po');
    expect(await deathsIn('N3')).toEqual([player('gossip'), player('innkeeper'), player('chambermaid')]);
    expect(await action('po', 'N3')).toMatchObject({ outcome: 'kill_succeeded' });
  });
});

describe('Trouble Brewing keeps its kill box', () => {
  beforeEach(() => nightTwo(TB_TEN));

  it('Review Focus 2: a kill confirmed without a prefill_key never goes out of date and never blocks dawn', async () => {
    await submit('imp', 'empath');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('empath'), newImpSeatId: null });
    // Kills confirmed before the app saved what each one was based on have no prefill_key.
    await db.query('update night_actions set prefill_key = null where id = $1', [(await action('imp')).id]);
    await setPoisonOverride(db, g.gameId, id('imp'), true); // today's suggestion is now "no kill"
    const imp = await row('imp');
    expect(imp.step).toBeNull();
    expect(imp.kill).toMatchObject({ suggestion: { outcome: 'poisoned_no_effect' }, confirmed: { outcome: 'kill_succeeded' } });
    expect((await errOf(confirm('imp', drunk('empath'))))?.code).toBe('INVALID_STATE');
    expect((await errOf(undo('imp')))?.code).toBe('INVALID_STATE');
    await dawn(db, g.gameId);
    expect(await dayView(db, g.gameId)).not.toBeNull();
  });

  it('Review Focus 2: a night whose kill the old code confirmed goes to dawn untouched', async () => {
    await submit('poisoner', 'chef');
    await submit('imp', 'imp');
    // What the old confirmKill wrote: no step, no source and no prefill_key.
    const run = (sql: string, ...params: string[]) => db.query(sql, [g.gameId, ...params]);
    await run(`update night_actions set outcome = 'kill_succeeded', ability_worked = true where game_id = $1 and phase = 'N2' and player_id = $2`, player('imp'));
    await run(`insert into deaths (game_id, phase, player_id, cause, caused_by_player_id) values ($1, 'N2', $2, 'starpass_self_kill', $2)`, player('imp'));
    await run(`update seats set is_alive = false, died_in_phase = 'N2', death_cause = 'starpass_self_kill' where game_id = $1 and id = $2`, id('imp'));
    await run(
      `insert into role_changes (game_id, phase, player_id, from_character_id, to_character_id, from_alignment, to_alignment, cause)
       values ($1, 'N2', $2, 'scarletwoman', 'imp', 'evil', 'evil', 'starpass')`, player('scarletwoman'));
    await run(`update seats set current_character_id = 'imp' where game_id = $1 and id = $2`, id('scarletwoman'));
    const saved = async () => ({
      action: await action('imp'),
      deaths: (await run('select * from deaths where game_id = $1')).rows,
      changes: (await run('select * from role_changes where game_id = $1')).rows,
      seats: (await run('select id, is_alive, died_in_phase, death_cause, current_character_id from seats where game_id = $1 order by seat_number')).rows,
    });
    const before = await saved();
    expect(before.action.prefill_key).toBeNull();
    expect(await row('imp')).toMatchObject({ step: null, kill: { confirmed: { outcome: 'kill_succeeded', diedSeatId: id('imp'), newImpSeatId: id('scarletwoman') } } });

    await dawn(db, g.gameId);
    expect(await saved()).toEqual(before);
    const { rows: [d2] } = await run(`select alive_count_at_start from phases where game_id = $1 and phase = 'D2'`);
    expect(d2).toEqual({ alive_count_at_start: 9 });
    expect((await effects()).map(e => [e.effect, e.player_id])).toEqual([['poisoned', player('chef')]]);
    const { rows: cards } = await run(`select player_id from info_given where game_id = $1 and phase = 'N2' and info_type = 'role_reminder'`);
    expect(cards).toEqual([{ player_id: player('scarletwoman') }]);
  });

  it('a player’s own info and info a step sent them do not touch each other', async () => {
    await submit('imp', 'chef');
    const step = (await action('imp')).id;
    await sendInfo(db, g.gameId, id('empath'), { draft: { type: 'number', number: 0 } });
    await db.transaction(tx => applyResolution(tx, g.gameId, 'N2', step,
      resolution('recorded', { infoFor: [{ seatId: id('empath'), draft: { type: 'number', number: 2 } }] })));
    await sendInfo(db, g.gameId, id('empath'), { draft: { type: 'number', number: 1 } });
    const numbers = async () => (await db.query<{ shown_number: number }>(
      `select shown_number from info_given where game_id = $1 and phase = 'N2' and info_type = 'number' order by shown_number`, [g.gameId])).rows.map(r => r.shown_number);
    expect(await numbers()).toEqual([1, 2]);
    expect((await row('empath')).info?.sent?.draft).toEqual({ type: 'number', number: 1 });
    await db.transaction(tx => undoStep(tx, g.gameId, 'N2', step));
    expect(await numbers()).toEqual([1]);
  });

  it('a Poisoner marked dead by hand stops poisoning seats that act after the Demon, and dawn still records the poison', async () => {
    await submit('poisoner', 'empath');
    expect(await row('empath')).toMatchObject({ poisonedBy: 'poisoner', worked: false });
    await markDeath(db, g.gameId, id('poisoner'));
    expect(await row('empath')).toMatchObject({ poisonedBy: null, worked: true });
    // Undoing the death brings the poison back.
    const { rows: [d] } = await db.query<{ id: string }>('select id from deaths where game_id = $1', [g.gameId]);
    await undoDeath(db, g.gameId, d.id);
    expect(await row('empath')).toMatchObject({ poisonedBy: 'poisoner', worked: false });
    await markDeath(db, g.gameId, id('poisoner'));
    await dawn(db, g.gameId);
    expect(await effects()).toMatchObject([{ effect: 'poisoned', player_id: player('empath'), source_player_id: player('poisoner') }]);
  });

  it('a seat that acted before the Demon was still poisoned when it acted', async () => {
    await submit('poisoner', 'monk');
    await submit('monk', 'chef');
    await markDeath(db, g.gameId, id('poisoner'));
    expect(await row('monk')).toMatchObject({ poisonedBy: 'poisoner', worked: false });
    await dawn(db, g.gameId);
    expect(await action('monk')).toMatchObject({ was_poisoned: true, ability_worked: false });
    expect((await effects()).map(e => e.effect)).toEqual(['poisoned']); // no protection
  });

  it('a Poisoner who picks themself is recorded as poisoned, as before', async () => {
    await submit('poisoner', 'poisoner');
    expect(await row('poisoner')).toMatchObject({ poisonedBy: 'poisoner', worked: false });
    await dawn(db, g.gameId);
    expect(await action('poisoner')).toMatchObject({ was_poisoned: true, was_drunk: false, ability_worked: false });
    expect(await effects()).toMatchObject([{ effect: 'poisoned', player_id: player('poisoner'), source_player_id: player('poisoner') }]);
  });
});
