import { createTestDb } from '@/server/testDb';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, nightView, reopenPrompt, type NightRowCharacter } from '@/server/nightSt';
import { dayView, markDeath } from '@/server/day';
import { revealNext } from '@/server/phone';
import { applyResolution, undoStep } from '@/server/steps';
import { resolution } from '@/lib/characters/abilities/resolution';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
// 10 players, 7/0/2/1.
const TEN = ['monk', 'ravenkeeper', 'soldier', 'mayor', 'empath', 'chef', 'washerwoman', 'poisoner', 'scarletwoman', 'imp'];

const id = (c: string) => g.seatOf(c).id;
const player = (c: string) => g.seatOf(c).playerId;
const submit = async (who: string, ...targets: string[]) => {
  const p = (await openPrompt(db, g.seatOf(who)))!;
  return submitPrompt(db, g.seatOf(who), { promptId: p.promptId, targetSeatIds: targets.map(id) });
};
const seatState = async (c: string) =>
  (await db.query<{ is_alive: boolean; current_character_id: string; current_alignment: string; died_in_phase: string | null; death_cause: string | null }>(
    'select is_alive, current_character_id, current_alignment, died_in_phase, death_cause from seats where id = $1', [id(c)])).rows[0];
const actionId = async (c: string) =>
  (await db.query<{ id: string }>(
    `select id from night_actions where game_id = $1 and phase = 'N2' and player_id = $2`, [g.gameId, player(c)])).rows[0].id;
const deaths = async () =>
  (await db.query<{ player_id: string; cause: string; step_action_id: string | null; source_character_id: string | null }>(
    `select player_id, cause::text as cause, step_action_id, source_character_id from deaths where game_id = $1 order by cause`, [g.gameId])).rows;
const changes = async () =>
  (await db.query<{ player_id: string; cause: string; from_character_id: string; to_character_id: string; step_action_id: string | null; source_character_id: string | null }>(
    `select player_id, cause::text as cause, from_character_id, to_character_id, step_action_id, source_character_id
     from role_changes where game_id = $1`, [g.gameId])).rows;
const impRow = async () =>
  (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === 'imp')!;

beforeEach(async () => {
  db = await createTestDb();
  g = await startedGame(db, TEN);
  await openNight(db, g.gameId);
  await dawn(db, g.gameId);
  for (const s of g.seats) await revealNext(db, s); // night 1's dawn cards
  await openNight(db, g.gameId); // N2
});

describe('a confirmed kill is a step with a source', () => {
  it('writes its death and starpass with the step and the Imp as their source', async () => {
    await submit('imp', 'imp');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('imp'), newImpSeatId: id('scarletwoman') });
    const step = await actionId('imp');
    expect(await deaths()).toEqual([{ player_id: player('imp'), cause: 'starpass_self_kill', step_action_id: step, source_character_id: 'imp' }]);
    expect(await changes()).toEqual([{
      player_id: player('scarletwoman'), cause: 'starpass', from_character_id: 'scarletwoman', to_character_id: 'imp',
      step_action_id: step, source_character_id: 'imp',
    }]);
  });

  it('re-confirming replaces the step, and undoing it leaves nothing behind', async () => {
    await submit('imp', 'mayor');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('mayor'), newImpSeatId: null });
    await confirmKill(db, g.gameId, { outcome: 'mayor_redirect', diedSeatId: id('chef'), newImpSeatId: null });
    expect(await deaths()).toEqual([{ player_id: player('chef'), cause: 'demon_kill', step_action_id: await actionId('imp'), source_character_id: 'imp' }]);
    expect((await seatState('mayor')).is_alive).toBe(true);

    await reopenPrompt(db, g.gameId, id('imp'), 'dusk');
    expect(await deaths()).toEqual([]);
    expect(await changes()).toEqual([]);
    for (const c of TEN) expect(await seatState(c)).toMatchObject({ is_alive: true, current_character_id: c, death_cause: null });
  });

  it('applyResolution writes every kind of row for the step, and undoStep takes back exactly those', async () => {
    await submit('imp', 'chef');
    const step = await actionId('imp');
    await markDeath(db, g.gameId, id('empath')); // by hand: not part of the step
    // The day before: one marked tonight stands after the Demon's step, which could not bring them back.
    await db.query(`update deaths set phase = 'D1' where game_id = $1`, [g.gameId]);
    await db.transaction(tx => applyResolution(tx, g.gameId, 'N2', step, {
      outcome: 'kill_succeeded',
      deaths: [{ seatId: id('chef'), cause: 'demon_kill', sourceCharacterId: 'imp', sourceSeatId: id('imp') }],
      effects: [{ seatId: id('soldier'), effect: 'poisoned', sourceSeatId: id('imp'), sourceCharacterId: 'imp', needsLiveSource: false }],
      roleChanges: [{ seatId: id('poisoner'), toCharacterId: 'imp', toAlignment: 'evil' }],
      revivals: [{ seatId: id('empath') }],
      choices: [], infoFor: [],
      abilityWorked: true, roleChangeCause: 'ability',
    }));
    expect(await seatState('chef')).toMatchObject({ is_alive: false, died_in_phase: 'N2', death_cause: 'demon_kill' });
    expect(await seatState('poisoner')).toMatchObject({ current_character_id: 'imp', current_alignment: 'evil' });
    expect(await seatState('empath')).toMatchObject({ is_alive: true, died_in_phase: null, death_cause: null });
    const { rows: effects } = await db.query(
      `select player_id, effect::text as effect, source_player_id, source_character_id, step_action_id from status_effects where game_id = $1 and phase = 'N2'`, [g.gameId]);
    expect(effects).toEqual([{ player_id: player('soldier'), effect: 'poisoned', source_player_id: player('imp'), source_character_id: 'imp', step_action_id: step }]);
    const { rows: revivals } = await db.query(
      `select phase, player_id, source_character_id, step_action_id from revivals where game_id = $1`, [g.gameId]);
    expect(revivals).toEqual([{ phase: 'N2', player_id: player('empath'), source_character_id: 'imp', step_action_id: step }]);
    const { rows: [action] } = await db.query('select outcome::text as outcome, ability_worked from night_actions where id = $1', [step]);
    expect(action).toEqual({ outcome: 'kill_succeeded', ability_worked: true });

    await db.transaction(tx => undoStep(tx, g.gameId, 'N2', step));
    expect(await seatState('chef')).toMatchObject({ is_alive: true, died_in_phase: null, death_cause: null });
    expect(await seatState('poisoner')).toMatchObject({ current_character_id: 'poisoner', current_alignment: 'evil' });
    // The hand-marked death is back as it was.
    expect(await seatState('empath')).toMatchObject({ is_alive: false, died_in_phase: 'D1', death_cause: 'other' });
    expect(await deaths()).toEqual([{ player_id: player('empath'), cause: 'other', step_action_id: null, source_character_id: null }]);
    expect(await changes()).toEqual([]);
    expect((await db.query(`select 1 from status_effects where game_id = $1 and phase = 'N2'`, [g.gameId])).rows).toEqual([]);
    expect((await db.query('select 1 from revivals where game_id = $1', [g.gameId])).rows).toEqual([]);
    const { rows: [undone] } = await db.query('select outcome, ability_worked from night_actions where id = $1', [step]);
    expect(undone).toEqual({ outcome: null, ability_worked: null });
  });
});

describe('undoing a revival', () => {
  it('restores the seat from its own latest death, not one the same step wrote', async () => {
    await submit('imp', 'chef');
    const step = await actionId('imp');
    // Empath died earlier (N1, by hand); the step kills the Chef and revives and re-kills the Empath.
    await db.query(`insert into deaths (game_id, phase, player_id, cause) values ($1, 'N1', $2, 'other')`, [g.gameId, player('empath')]);
    await db.query(`update seats set is_alive = false, died_in_phase = 'N1', death_cause = 'other' where id = $1`, [id('empath')]);
    await db.transaction(tx => applyResolution(tx, g.gameId, 'N2', step, {
      outcome: 'kill_succeeded',
      deaths: [
        { seatId: id('chef'), cause: 'demon_kill', sourceCharacterId: 'imp', sourceSeatId: id('imp') },
        { seatId: id('empath'), cause: 'demon_kill', sourceCharacterId: 'imp', sourceSeatId: id('imp') },
      ],
      effects: [], roleChanges: [], revivals: [{ seatId: id('empath') }], choices: [], infoFor: [],
      abilityWorked: true, roleChangeCause: 'ability',
    }));
    await db.transaction(tx => undoStep(tx, g.gameId, 'N2', step));
    expect(await seatState('chef')).toMatchObject({ is_alive: true, died_in_phase: null, death_cause: null });
    expect(await seatState('empath')).toMatchObject({ is_alive: false, died_in_phase: 'N1', death_cause: 'other' });
  });
});

describe('steps taken back in any order', () => {
  // Two steps of one night: the Monk's action stands in for an earlier step, the Imp's for a later one.
  let early: string;
  let late: string;
  const apply = (step: string, parts: Parameters<typeof resolution>[1]) =>
    db.transaction(tx => applyResolution(tx, g.gameId, 'N2', step, resolution('recorded', parts)));
  const undo = (step: string) => db.transaction(tx => undoStep(tx, g.gameId, 'N2', step));
  const kill = (who: string, by: string) =>
    ({ deaths: [{ seatId: id(who), cause: 'ability' as const, sourceCharacterId: by, sourceSeatId: id(by) }] });
  const revive = (who: string) => ({ revivals: [{ seatId: id(who) }] });
  const ALIVE = { is_alive: true, died_in_phase: null, death_cause: null };
  beforeEach(async () => {
    await submit('monk', 'soldier');
    await submit('imp', 'soldier');
    [early, late] = [await actionId('monk'), await actionId('imp')];
  });

  it('a kill undone before the revival that followed it leaves the player alive', async () => {
    await apply(early, kill('chef', 'monk'));
    await apply(late, revive('chef'));
    await undo(early);
    expect(await seatState('chef')).toMatchObject(ALIVE);
    await undo(late); // confirmed again, this time with nobody to revive
    await apply(late, {});
    expect(await deaths()).toEqual([]);
    expect(await seatState('chef')).toMatchObject(ALIVE);
  });

  it('a revival undone before the kill that followed it leaves the player dead from the first death', async () => {
    await db.query(`insert into deaths (game_id, phase, player_id, cause) values ($1, 'D1', $2, 'execution')`, [g.gameId, player('chef')]);
    await db.query(`update seats set is_alive = false, died_in_phase = 'D1', death_cause = 'execution' where id = $1`, [id('chef')]);
    await apply(early, revive('chef'));
    await apply(late, kill('chef', 'imp'));
    await undo(early);
    expect(await seatState('chef')).toMatchObject({ is_alive: false, died_in_phase: 'N2', death_cause: 'ability' });
    await undo(late);
    expect(await seatState('chef')).toMatchObject({ is_alive: false, died_in_phase: 'D1', death_cause: 'execution' });
  });

  it('an earlier step saved again does not overrule the later one', async () => {
    await apply(early, kill('chef', 'monk'));
    await apply(late, revive('chef'));
    await undo(early);
    await apply(early, kill('chef', 'monk'));
    expect(await seatState('chef')).toMatchObject(ALIVE); // killed, then revived
    await undo(late);
    expect(await seatState('chef')).toMatchObject({ is_alive: false, died_in_phase: 'N2', death_cause: 'ability' });
  });
});

// Review Focus 1: a night started on the old code, whose kill was confirmed before the deploy.
describe('a game in progress during the deploy', () => {
  /** What the old confirmKill wrote: no step and no source on any row. */
  const oldStarpass = async () => {
    await db.query(
      `update night_actions set outcome = 'kill_succeeded', ability_worked = true
       where game_id = $1 and phase = 'N2' and player_id = $2 and character_id_used = 'imp'`, [g.gameId, player('imp')]);
    await db.query(
      `insert into deaths (game_id, phase, player_id, cause, caused_by_player_id) values ($1, 'N2', $2, 'starpass_self_kill', $2)`,
      [g.gameId, player('imp')]);
    await db.query(`update seats set is_alive = false, died_in_phase = 'N2', death_cause = 'starpass_self_kill' where id = $1`, [id('imp')]);
    await db.query(
      `insert into role_changes (game_id, phase, player_id, from_character_id, to_character_id, from_alignment, to_alignment, cause)
       values ($1, 'N2', $2, 'poisoner', 'imp', 'evil', 'evil', 'starpass')`, [g.gameId, player('poisoner')]);
    await db.query(`update seats set current_character_id = 'imp', current_alignment = 'evil' where id = $1`, [id('poisoner')]);
  };

  it('shows the old confirmation, then re-confirms it as one death and one starpass', async () => {
    await submit('imp', 'imp');
    await oldStarpass();
    expect((await impRow()).kill?.confirmed).toEqual({ outcome: 'kill_succeeded', diedSeatId: id('imp'), newImpSeatId: id('poisoner') });

    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('imp'), newImpSeatId: id('scarletwoman') });
    const step = await actionId('imp');
    expect(await deaths()).toEqual([{ player_id: player('imp'), cause: 'starpass_self_kill', step_action_id: step, source_character_id: 'imp' }]);
    expect(await changes()).toEqual([{
      player_id: player('scarletwoman'), cause: 'starpass', from_character_id: 'scarletwoman', to_character_id: 'imp',
      step_action_id: step, source_character_id: 'imp',
    }]);
    expect(await seatState('poisoner')).toMatchObject({ current_character_id: 'poisoner', current_alignment: 'evil' });
    expect(await seatState('scarletwoman')).toMatchObject({ current_character_id: 'imp' });

    await dawn(db, g.gameId);
    const { rows: [d2] } = await db.query<{ alive_count_at_start: number }>(
      `select alive_count_at_start from phases where game_id = $1 and phase = 'D2'`, [g.gameId]);
    expect(d2.alive_count_at_start).toBe(9);
    const { rows: cards } = await db.query<{ player_id: string }>(
      `select player_id from info_given where game_id = $1 and phase = 'N2' and info_type = 'role_reminder'`, [g.gameId]);
    expect(cards).toEqual([{ player_id: player('scarletwoman') }]);
  });

  it('an old confirmation changed to no death leaves nothing behind', async () => {
    await submit('imp', 'imp');
    await oldStarpass();
    await confirmKill(db, g.gameId, { outcome: 'blocked_by_monk', diedSeatId: null, newImpSeatId: null });
    expect(await deaths()).toEqual([]);
    expect(await changes()).toEqual([]);
    expect(await seatState('imp')).toMatchObject({ is_alive: true, current_character_id: 'imp', death_cause: null });
    expect(await seatState('poisoner')).toMatchObject({ current_character_id: 'poisoner' });
  });

  it('reopening the Imp undoes an old confirmation', async () => {
    await submit('imp', 'imp');
    await oldStarpass();
    await reopenPrompt(db, g.gameId, id('imp'), 'dusk');
    expect(await deaths()).toEqual([]);
    expect(await changes()).toEqual([]);
    expect(await seatState('poisoner')).toMatchObject({ current_character_id: 'poisoner' });
  });

  it('an old Poisoner poison row (no source character) still lasts only while the Poisoner lives', async () => {
    await submit('poisoner', 'soldier');
    await dawn(db, g.gameId);
    await db.query(`update status_effects set source_character_id = null, step_action_id = null where game_id = $1`, [g.gameId]);
    expect((await dayView(db, g.gameId))!.impairedSeatIds).toEqual([id('soldier')]);
    await markDeath(db, g.gameId, id('poisoner'));
    expect((await dayView(db, g.gameId))!.impairedSeatIds).toEqual([]);
  });
});

// Review Focus 5.
describe('a death marked by hand and the Imp’s kill in the same night', () => {
  it('undoing the kill takes back only the kill’s death', async () => {
    await submit('imp', 'chef');
    await markDeath(db, g.gameId, id('empath'));
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    expect((await deaths()).map(d => [d.player_id, d.cause])).toEqual([[player('chef'), 'demon_kill'], [player('empath'), 'other']]);

    await confirmKill(db, g.gameId, { outcome: 'blocked_by_monk', diedSeatId: null, newImpSeatId: null });
    expect((await deaths()).map(d => [d.player_id, d.cause])).toEqual([[player('empath'), 'other']]);
    expect(await seatState('empath')).toMatchObject({ is_alive: false, death_cause: 'other' });

    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    await reopenPrompt(db, g.gameId, id('imp'), 'dusk');
    expect((await deaths()).map(d => [d.player_id, d.cause])).toEqual([[player('empath'), 'other']]);
    expect(await seatState('chef')).toMatchObject({ is_alive: true, death_cause: null });
    expect(await seatState('empath')).toMatchObject({ is_alive: false, death_cause: 'other' });
  });
});

describe('dawn records where each effect came from', () => {
  it('the Poisoner’s poison and the Monk’s protection carry their source character and step', async () => {
    await submit('poisoner', 'soldier');
    await submit('monk', 'chef');
    await dawn(db, g.gameId);
    const { rows } = await db.query<{ effect: string; player_id: string; source_player_id: string | null; source_character_id: string | null; step_action_id: string | null }>(
      `select effect::text as effect, player_id, source_player_id, source_character_id, step_action_id
       from status_effects where game_id = $1 and phase = 'N2' order by effect`, [g.gameId]);
    expect(rows).toEqual([
      { effect: 'poisoned', player_id: player('soldier'), source_player_id: player('poisoner'), source_character_id: 'poisoner', step_action_id: await actionId('poisoner') },
      { effect: 'protected', player_id: player('chef'), source_player_id: player('monk'), source_character_id: 'monk', step_action_id: await actionId('monk') },
    ]);
  });
});
