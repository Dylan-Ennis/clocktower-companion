import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DayPanel } from '@/app/st/[gameId]/DayPanel';
import { ConfirmProvider } from '@/components/ui/Confirm';
import * as day from '@/server/day';
import type { Db } from '@/server/db';
import { loadActiveEffects, writeEffect } from '@/server/effects';
import { winSuggestion } from '@/server/endGame';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { phoneView, revealNext } from '@/server/phone';
import { confirmStep } from '@/server/steps';
import { stView, type StView } from '@/server/stView';
import { tableView } from '@/server/table';
import { createTestDb } from '@/server/testDb';

const TEN = ['gossip', 'minstrel', 'fool', 'pacifist', 'sailor', 'professor', 'exorcist', 'devilsadvocate', 'mastermind', 'po'];
const WITH_MOONCHILD = ['gossip', 'sailor', 'professor', 'innkeeper', 'pacifist', 'moonchild', 'assassin', 'shabaloth'];

// The script is available in the test without changing its release setting.
beforeAll(() => vi.stubEnv('ALLOW_UNRELEASED_SCRIPTS', '1'));
afterAll(() => vi.unstubAllEnvs());

let db: Db;
let g: StartedGame;
const id = (who: string) => g.seatOf(who).id;
const player = (who: string) => g.seatOf(who).playerId;
const view = async () => (await day.dayView(db, g.gameId))!;
const alive = async (who: string) => (await db.query<{ is_alive: boolean }>(
  'select is_alive from seats where id = $1', [id(who)])).rows[0].is_alive;
const abilities = async (who: string) => (await db.query<{ character_id: string; target_id: string | null; result: string }>(
  'select character_id, target_id, result::text as result from day_abilities where game_id = $1 and player_id = $2 order by result::text',
  [g.gameId, player(who)])).rows;
const effects = async (source: string) => (await db.query<{ id: string; player_id: string; effect: string; ends_phase: string | null }>(
  'select id, player_id, effect::text as effect, ends_phase from status_effects where game_id = $1 and source_character_id = $2 order by effect::text',
  [g.gameId, source])).rows;
const deaths = async (who: string) => (await db.query<{ id: string; phase: string; cause: string }>(
  'select id, phase, cause::text as cause from deaths where game_id = $1 and player_id = $2 order by created_at, id', [g.gameId, player(who)])).rows;
const nightRow = async (who: string) => (await nightView(db, g.gameId)).rows
  .find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === who);

async function toDay() {
  await dawn(db, g.gameId);
  for (const s of g.seats) await revealNext(db, s);
}
async function dayOne(cast = TEN) {
  db = await createTestDb();
  g = await startedGame(db, cast, { scriptId: 'bad-moon-rising' });
  await openNight(db, g.gameId);
  await toDay();
}
async function onTheBlock(who: string) {
  const { nominationId } = await day.addNomination(db, g.gameId, id('sailor'), id(who));
  await day.setVotes(db, g.gameId, nominationId, { count: (await view()).threshold });
  return nominationId;
}
const execute = (nominationId: string, survives?: boolean) =>
  day.execute(db, g.gameId, nominationId, { scarletWomanTakesOver: false, survives });
const mark = (who: string) => day.markDeath(db, g.gameId, id(who));
const poison = (who: string) => writeEffect(db, {
  gameId: g.gameId, phase: 'D1', playerId: player(who), effect: 'poisoned',
  endsPhase: null, sourcePlayerId: null, sourceCharacterId: null, stepActionId: null,
});

const renderDay = (view: StView) => renderToStaticMarkup(createElement(ConfirmProvider, null,
  createElement(DayPanel, { view, act: async () => undefined, offsetMs: 0 }),
));

it('an absent execution preview preserves the Scarlet Woman control', async () => {
  db = await createTestDb();
  g = await startedGame(db, ['mayor', 'soldier', 'chef', 'scarletwoman', 'imp']);
  await openNight(db, g.gameId);
  await toDay();
  const { nominationId } = await day.addNomination(db, g.gameId, id('mayor'), id('imp'));
  await day.setVotes(db, g.gameId, nominationId, { count: 3 });
  const current = await stView(db, g.gameId);
  const { executionScarletWomanSeatId, ...oldDay } = current.day!;
  expect(executionScarletWomanSeatId).toBe(id('scarletwoman'));
  const render = (data: day.DayView | typeof oldDay) => renderDay({ ...current, day: data as day.DayView });

  expect(render(oldDay)).toContain('becomes the Imp');
  expect(render({ ...oldDay, executionScarletWomanSeatId: null })).not.toContain('becomes the Imp');
});

it('a Pacifist choice records a survival as the day’s execution, with no death', async () => {
  await dayOne();
  const n = await onTheBlock('gossip');
  expect((await view()).execution).toEqual({ needsChoice: 'survives' });
  await expect(execute(n)).rejects.toMatchObject({ code: 'INVALID_INPUT', message: 'Choose whether the player dies' });
  expect((await view()).executionDone).toBe(false);

  await execute(n, true);
  expect(await alive('gossip')).toBe(true);
  expect(await deaths('gossip')).toEqual([]);
  expect(await abilities('gossip')).toEqual([{ character_id: 'pacifist', target_id: null, result: 'execution_survived' }]);
  expect(await view()).toMatchObject({ executionDone: true, survivedExecutionSeatId: id('gossip') });

  await day.undoExecution(db, g.gameId, n);
  expect(await abilities('gossip')).toEqual([]);
  expect((await view()).executionDone).toBe(false);
  await execute(n, false);
  expect(await alive('gossip')).toBe(false);
});

it('a Pacifist choice is required when the executed Sailor would also survive on their own', async () => {
  await dayOne();
  const n = await onTheBlock('sailor');
  await expect(execute(n)).rejects.toMatchObject({ code: 'INVALID_INPUT', message: 'Choose whether the player dies' });
  expect((await view()).execution).toEqual({ needsChoice: 'survives' });
  await execute(n, true);
  expect(await abilities('sailor')).toEqual([{ character_id: 'pacifist', target_id: null, result: 'execution_survived' }]);

  await day.undoExecution(db, g.gameId, n);
  await execute(n, false);
  expect(await abilities('sailor')).toEqual([{ character_id: 'sailor', target_id: null, result: 'execution_survived' }]);
  expect(await alive('sailor')).toBe(true);
  expect(await deaths('sailor')).toEqual([]);
});

it('a survival cannot be submitted for an execution with no corresponding choice', async () => {
  await dayOne();
  const n = await onTheBlock('devilsadvocate');
  await expect(execute(n, true)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  expect(await view()).toMatchObject({ executionDone: false, deathsToday: [] });
  expect(await abilities('devilsadvocate')).toEqual([]);
});

it('undoing the death removes only the drunk rows created by the Minstrel this execution', async () => {
  await dayOne();
  await mark('gossip');
  const { rows: [unrelated] } = await db.query<{ id: string }>(
    `insert into status_effects (game_id, phase, player_id, effect, source_player_id, source_character_id)
     values ($1, 'D1', $2, 'drunk', $3, 'minstrel') returning id`,
    [g.gameId, player('gossip'), player('minstrel')]);
  const n = await onTheBlock('devilsadvocate');
  await execute(n);

  const made = (await effects('minstrel')).filter(e => e.id !== unrelated.id);
  expect(made.map(e => e.player_id).sort()).toEqual(TEN.filter(who => who !== 'minstrel').map(player).sort());
  expect(made.every(e => e.effect === 'drunk' && e.ends_phase === 'D2')).toBe(true);

  await day.undoDeath(db, g.gameId, (await deaths('devilsadvocate'))[0].id);
  expect(await alive('devilsadvocate')).toBe(true);
  expect((await view()).executionDone).toBe(false);
  expect((await effects('minstrel')).map(e => e.id)).toEqual([unrelated.id]);
});

it('the Minstrel’s drunkenness carries into the night and next day and expires at their dusk', async () => {
  await dayOne();
  await execute(await onTheBlock('devilsadvocate'));
  const drunkByMinstrel = async (phase: string) => (await loadActiveEffects(db, g.gameId, phase))
    .filter(e => e.effect === 'drunk' && e.sourceCharacterId === 'minstrel');
  await openNight(db, g.gameId);
  expect(await drunkByMinstrel('N2')).toHaveLength(TEN.length - 1);
  await toDay();
  expect((await view()).impairedSeatIds).toContain(id('po'));
  await openNight(db, g.gameId);
  expect(await drunkByMinstrel('N3')).toEqual([]);
});

it('undoing an execution that the Fool survived restores their ability', async () => {
  await dayOne();
  await mark('pacifist');
  const n = await onTheBlock('fool');
  await execute(n);
  expect(await alive('fool')).toBe(true);
  expect(await deaths('fool')).toEqual([]);
  expect(await abilities('fool')).toEqual([{ character_id: 'fool', target_id: null, result: 'execution_survived' }]);
  expect(await effects('fool')).toMatchObject([{ player_id: player('fool'), effect: 'used' }]);

  await day.undoExecution(db, g.gameId, n);
  expect(await effects('fool')).toEqual([]);
  expect(await abilities('fool')).toEqual([]);
  expect((await view()).executionDone).toBe(false);
});

it('undoing the Demon’s execution removes the Mastermind’s extra day', async () => {
  await dayOne();
  const n = await onTheBlock('po');
  await execute(n);
  expect((await view()).extraDay).toEqual({ endsOnPhase: 'D2' });
  expect(await effects('mastermind')).toMatchObject([{ player_id: player('mastermind'), effect: 'used', ends_phase: 'D2' }]);
  expect((await winSuggestion(db, g.gameId)).win).toBeNull();

  await day.undoExecution(db, g.gameId, n);
  expect(await alive('po')).toBe(true);
  expect((await view()).extraDay).toBeNull();
  expect(await effects('mastermind')).toEqual([]);
});

it('the Mastermind’s extra day opens with a conditional win suggestion', async () => {
  await dayOne();
  await execute(await onTheBlock('po'));
  await openNight(db, g.gameId);
  expect((await winSuggestion(db, g.gameId)).win).toBeNull();
  await toDay();
  expect((await view()).extraDay).toEqual({ endsOnPhase: 'D2' });
  expect(await stView(db, g.gameId)).toMatchObject({
    game: { status: 'in_progress' },
    end: { suggestion: { team: 'good', reason: 'mastermind_no_execution' }, result: null },
  });
});

it('a poisoned Mastermind does not extend the game', async () => {
  await dayOne();
  await poison('mastermind');
  await execute(await onTheBlock('po'));
  expect((await view()).extraDay).toBeNull();
  expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'good', reason: 'demon_executed' });
});

it('a first Zombuul execution is publicly a death and leaves no marks after undo', async () => {
  await dayOne([...TEN.slice(0, -1), 'zombuul']);
  const n = await onTheBlock('zombuul');
  await execute(n);

  expect(await deaths('zombuul')).toMatchObject([{ phase: 'D1', cause: 'execution' }]);
  expect(await alive('zombuul')).toBe(true);
  expect((await tableView(db, g.gameId)).seats.at(-1)).toMatchObject({ dead: true });
  expect(await phoneView(db, g.seatOf('zombuul'))).toMatchObject({ life: { dead: true } });
  expect((await winSuggestion(db, g.gameId)).win).toBeNull();
  expect((await view()).extraDay).toBeNull();

  await day.undoExecution(db, g.gameId, n);
  expect(await deaths('zombuul')).toEqual([]);
  expect(await effects('zombuul')).toEqual([]);
  expect((await tableView(db, g.gameId)).seats.at(-1)).toMatchObject({ dead: false });
});

it('undoing the Zombuul’s real execution keeps a seeming death that already happened that day', async () => {
  await dayOne([...TEN.slice(0, -1), 'zombuul']);
  await mark('zombuul');
  const before = await effects('zombuul');
  const n = await onTheBlock('zombuul');
  await execute(n);
  expect(await alive('zombuul')).toBe(false);
  expect((await view()).extraDay).toEqual({ endsOnPhase: 'D2' });

  await day.undoExecution(db, g.gameId, n);
  expect(await alive('zombuul')).toBe(true);
  expect(await effects('zombuul')).toEqual(before);
  expect(await deaths('zombuul')).toMatchObject([{ cause: 'other' }]);
  expect((await tableView(db, g.gameId)).seats.at(-1)).toMatchObject({ dead: true });
});

it('the Gossip’s statement can be corrected or cleared, and a true one gives tonight’s step', async () => {
  await dayOne();
  await poison('gossip');
  expect((await view()).gossipStatements).toEqual([{ seatId: id('gossip'), result: null }]);
  await day.recordGossip(db, g.gameId, id('gossip'), 'gossip_false');
  await day.recordGossip(db, g.gameId, id('gossip'), 'gossip_unsure');
  expect(await abilities('gossip')).toEqual([{ character_id: 'gossip', target_id: null, result: 'gossip_unsure' }]);
  await day.recordGossip(db, g.gameId, id('gossip'), null);
  expect(await abilities('gossip')).toEqual([]);

  await day.recordGossip(db, g.gameId, id('gossip'), 'gossip_true');
  expect((await view()).gossipStatements).toEqual([{ seatId: id('gossip'), result: 'gossip_true' }]);
  await openNight(db, g.gameId);
  expect(await nightRow('gossip')).toMatchObject({ step: { choices: [{ kind: 'pick_victim' }] } });
});

it('a saved Gossip statement stays available to clear after the Gossip dies', async () => {
  await dayOne();
  await day.recordGossip(db, g.gameId, id('gossip'), 'gossip_true');
  await mark('gossip');

  const current = await stView(db, g.gameId);
  expect(current.day?.gossipStatements).toEqual([{ seatId: id('gossip'), result: 'gossip_true' }]);
  const html = renderDay(current);
  expect(html).toContain('Clear statement');
  expect(html).not.toContain('aria-label="Gossip statement"');
  await expect(day.recordGossip(db, g.gameId, id('gossip'), 'gossip_false')).rejects.toMatchObject({ code: 'INVALID_STATE' });

  await day.recordGossip(db, g.gameId, id('gossip'), null);
  expect((await view()).gossipStatements).toEqual([]);
  expect(await abilities('gossip')).toEqual([]);
});

it('the Moonchild can pick only after a death and can change or clear the pick', async () => {
  await dayOne([...WITH_MOONCHILD.slice(0, -1), 'zombuul']);
  expect((await view()).moonchildPicks).toEqual([]);
  await expect(day.recordMoonchildPick(db, g.gameId, id('moonchild'), id('assassin'))).rejects.toMatchObject({ code: 'INVALID_STATE' });
  await execute(await onTheBlock('moonchild'), true);
  expect((await view()).moonchildPicks).toEqual([]);

  await poison('moonchild');
  await mark('moonchild');
  await mark('zombuul');
  expect((await view()).moonchildPicks).toEqual([{ seatId: id('moonchild'), targetSeatId: null }]);
  await expect(day.recordMoonchildPick(db, g.gameId, id('moonchild'), id('zombuul'))).rejects.toMatchObject({ code: 'INVALID_TARGETS' });

  const survival = { character_id: 'pacifist', target_id: null, result: 'execution_survived' };
  await day.recordMoonchildPick(db, g.gameId, id('moonchild'), id('professor'));
  await day.recordMoonchildPick(db, g.gameId, id('moonchild'), null);
  expect(await abilities('moonchild')).toEqual([survival]);
  await day.recordMoonchildPick(db, g.gameId, id('moonchild'), id('professor'));
  await day.recordMoonchildPick(db, g.gameId, id('moonchild'), id('assassin'));
  expect(await abilities('moonchild')).toEqual([
    survival,
    { character_id: 'moonchild', target_id: player('assassin'), result: 'moonchild_pick' },
  ]);
  expect((await view()).moonchildPicks).toEqual([{ seatId: id('moonchild'), targetSeatId: id('assassin') }]);
  await openNight(db, g.gameId);
  expect(await nightRow('moonchild')).toMatchObject({ step: { prefill: { deaths: [] } } });
});

it('undoing a Moonchild’s death clears their pick for that death', async () => {
  await dayOne(WITH_MOONCHILD);
  await execute(await onTheBlock('moonchild'), false);
  expect((await view()).moonchildPicks).toEqual([{ seatId: id('moonchild'), targetSeatId: null }]);
  await day.recordMoonchildPick(db, g.gameId, id('moonchild'), id('professor'));
  await day.undoDeath(db, g.gameId, (await deaths('moonchild'))[0].id);
  expect((await view()).moonchildPicks).toEqual([]);
  expect(await abilities('moonchild')).toEqual([]);
});

it('a revived Moonchild can make a fresh choice when they die again', async () => {
  await dayOne(WITH_MOONCHILD);
  const strike = async (targets: string[], revivals: string[] = []) => {
    await openNight(db, g.gameId);
    const demon = g.seatOf('shabaloth');
    const prompt = (await openPrompt(db, demon))!;
    await submitPrompt(db, demon, { promptId: prompt.promptId, targetSeatIds: targets.map(id) });
    const result = (await nightRow('shabaloth'))!.step!.prefill;
    await confirmStep(db, g.gameId, { seatId: demon.id, result: { ...result, revivals: revivals.map(id) } });
    await toDay();
  };
  await strike(['moonchild', 'innkeeper']);
  expect((await view()).moonchildPicks).toEqual([{ seatId: id('moonchild'), targetSeatId: null }]);
  await day.recordMoonchildPick(db, g.gameId, id('moonchild'), id('assassin'));

  await strike(['gossip', 'pacifist'], ['moonchild']);
  expect(await alive('moonchild')).toBe(true);
  expect((await view()).moonchildPicks).toEqual([]);
  await mark('moonchild');
  expect((await view()).moonchildPicks).toEqual([{ seatId: id('moonchild'), targetSeatId: null }]);
  await day.recordMoonchildPick(db, g.gameId, id('moonchild'), id('professor'));

  await openNight(db, g.gameId);
  expect(await nightRow('moonchild')).toMatchObject({ step: { prefill: { deaths: [{ seatId: id('professor') }] } } });
});
