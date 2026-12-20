// The Zombuul's first death: the table sees a death, the game does not. Everything a phone or the
// table can fetch has to look the same as for a player who really died.
import { daySeatsOf } from '@/app/st/[gameId]/scarlet';
import { dayView, execute, addNomination, markDeath, setLoggingLevel, setVotes, undoDeath } from '@/server/day';
import type { Db } from '@/server/db';
import { appearsDeadSql, loadActiveEffects, publiclyAliveSql } from '@/server/effects';
import { winSuggestion } from '@/server/endGame';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { phoneView, revealNext } from '@/server/phone';
import { castVote, nominateFromPhone, startVote } from '@/server/phoneVote';
import { confirmStep, undoGenericStep } from '@/server/steps';
import { stView } from '@/server/stView';
import { tableView } from '@/server/table';
import { createTestDb } from '@/server/testDb';

// 10 players, 7/0/2/1.
const TEN = ['sailor', 'innkeeper', 'professor', 'chambermaid', 'fool', 'pacifist', 'gossip', 'devilsadvocate', 'assassin', 'zombuul'];
const DECOY = 'Pick the player you suspect most';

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
/** Night 1 over: the game is on day 1 with everyone alive. */
const dayOne = async (cast = TEN, opts: Parameters<typeof startedGame>[2] = {}) => {
  db = await createTestDb();
  g = await startedGame(db, cast, { scriptId: 'bad-moon-rising', ...opts });
  await openNight(db, g.gameId);
  await toDay();
};
const mark = (who: string) => markDeath(db, g.gameId, id(who));
const pick = async (who: string, ...targets: string[]) =>
  submitPrompt(db, g.seatOf(who), { promptId: (await openPrompt(db, g.seatOf(who)))!.promptId, targetSeatIds: targets.map(id) });
const asked = async (who: string) => (await openPrompt(db, g.seatOf(who)))!.title;
const row = async (actingAs: string) =>
  (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === actingAs);
const confirm = async (who: string) => confirmStep(db, g.gameId, { seatId: id(who), result: (await row(who))!.step!.prefill });
/** What the database says of a player: the seat, the deaths, and the effects on them. */
const saved = async (who: string) => {
  const { rows: [seat] } = await db.query<{ is_alive: boolean; died_in_phase: string | null; death_cause: string | null }>(
    'select is_alive, died_in_phase, death_cause::text as death_cause from seats where id = $1', [id(who)]);
  const { rows: deaths } = await db.query<{ phase: string; cause: string }>(
    'select phase, cause::text as cause from deaths where game_id = $1 and player_id = $2 order by created_at', [g.gameId, player(who)]);
  const { rows: effects } = await db.query<{ effect: string; phase: string; source_character_id: string; ends_phase: string | null }>(
    `select effect::text as effect, phase, source_character_id, ends_phase from status_effects where game_id = $1 and player_id = $2
     and effect in ('used', 'appears_dead') order by effect::text`, [g.gameId, player(who)]);
  return { alive: seat.is_alive, diedIn: seat.died_in_phase, cause: seat.death_cause, deaths: deaths.map(d => `${d.phase} ${d.cause}`), effects: effects.map(e => `${e.phase} ${e.effect}`) };
};
const ALIVE = { alive: true, diedIn: null, cause: null, deaths: [], effects: [] };
const shownDead = async (who: string) => (await tableView(db, g.gameId)).seats[g.seatOf(who).seatNumber - 1].dead;
const stSeat = async (who: string) => (await stView(db, g.gameId)).seats.find(s => s.id === id(who))!;

describe('the first death, by day', () => {
  beforeEach(async () => {
    await dayOne();
    await mark('zombuul');
  });

  it('is saved as a death that only seems to happen: the player is really alive', async () => {
    expect(await saved('zombuul')).toEqual({ alive: true, diedIn: null, cause: null, deaths: ['D1 other'], effects: ['D1 appears_dead', 'D1 used'] });
  });

  it('other phones, its own phone and the table show it dead, exactly like a player who really died', async () => {
    await mark('gossip');
    const views = [await tableView(db, g.gameId)];
    for (const who of ['sailor', 'assassin', 'zombuul', 'gossip']) {
      const view = await phoneView(db, g.seatOf(who));
      if (view.screen !== 'waiting') throw new Error(view.screen);
      views.push(view.table);
      expect(view.life).toEqual({ dead: who === 'zombuul' || who === 'gossip', ghostVoteUsed: false });
    }
    for (const v of views) {
      const shown = (who: string) => ({ ...v.seats[g.seatOf(who).seatNumber - 1], seatNumber: 0, name: '' });
      expect(shown('zombuul')).toEqual({ seatNumber: 0, name: '', dead: true, ghostVoteUsed: false });
      expect(shown('zombuul')).toEqual(shown('gossip'));
    }
  });

  it('only the Storyteller’s screen tells them apart', async () => {
    await mark('gossip');
    expect(await stSeat('zombuul')).toMatchObject({ isAlive: true, looksDead: true });
    expect(await stSeat('gossip')).toMatchObject({ isAlive: false, looksDead: false });
    expect(await stSeat('sailor')).toMatchObject({ isAlive: true, looksDead: false });
    expect((await dayView(db, g.gameId))!.deathsToday.map(d => d.seatId).sort()).toEqual([id('zombuul'), id('gossip')].sort());
  });

  it('the vote threshold uses the public count, and it cannot nominate but can be nominated', async () => {
    expect(await dayView(db, g.gameId)).toMatchObject({ aliveCount: 9, threshold: 5 });
    await mark('gossip');
    expect(await dayView(db, g.gameId)).toMatchObject({ aliveCount: 8, threshold: 4 });
    const refused = await errOf(addNomination(db, g.gameId, id('gossip'), id('sailor')));
    expect(await errOf(addNomination(db, g.gameId, id('zombuul'), id('sailor')))).toEqual(refused);
    expect(refused).toMatchObject({ code: 'BAD_REQUEST', message: 'Dead players cannot nominate' });
    await addNomination(db, g.gameId, id('sailor'), id('zombuul'));
    expect((await dayView(db, g.gameId))!.nominations[0]).toMatchObject({ aliveCount: 8, threshold: 4 });
  });

  it('votes once more, with its ghost vote', async () => {
    await setLoggingLevel(db, g.gameId, 'full');
    const first = (await addNomination(db, g.gameId, id('sailor'), id('fool'))).nominationId;
    await setVotes(db, g.gameId, first, { yesSeatIds: [id('zombuul'), id('sailor')] });
    const { rows } = await db.query('select was_ghost_vote from votes where voter_id = $1', [player('zombuul')]);
    expect(rows).toEqual([{ was_ghost_vote: true }]);
    expect((await stSeat('zombuul')).ghostVoteUsed).toBe(true);
    const second = (await addNomination(db, g.gameId, id('fool'), id('sailor'))).nominationId;
    expect((await errOf(setVotes(db, g.gameId, second, { yesSeatIds: [id('zombuul')] })))?.code).toBe('BAD_REQUEST');
  });

  it('a second death is real, and good has won', async () => {
    expect((await winSuggestion(db, g.gameId)).win).toBeNull();
    await mark('zombuul');
    expect(await saved('zombuul')).toMatchObject({ alive: false, diedIn: 'D1', cause: 'other', deaths: ['D1 other', 'D1 other'], effects: ['D1 appears_dead', 'D1 used'] });
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'good', reason: 'other' });
    expect(await errOf(mark('zombuul'))).toMatchObject({ message: 'That player is already dead' });
  });

  it('an execution after it is a real death too', async () => {
    const { nominationId } = await addNomination(db, g.gameId, id('sailor'), id('zombuul'));
    await setVotes(db, g.gameId, nominationId, { count: 6 });
    await execute(db, g.gameId, nominationId, { scarletWomanTakesOver: false });
    expect(await saved('zombuul')).toMatchObject({ alive: false, cause: 'execution' });
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'good', reason: 'demon_executed' });
  });

  it('undoing it removes all three; the later of two deaths is undone first', async () => {
    const undoShown = async () => undoDeath(db, g.gameId, (await stSeat('zombuul')).undoableDeathId!);
    const { rows: [first] } = await db.query<{ id: string }>('select id from deaths where game_id = $1', [g.gameId]);
    await mark('zombuul');
    expect(await errOf(undoDeath(db, g.gameId, first.id))).toMatchObject({ code: 'INVALID_STATE', message: 'Undo their later death first' });
    await undoShown();
    expect(await saved('zombuul')).toMatchObject({ alive: true, deaths: ['D1 other'], effects: ['D1 appears_dead', 'D1 used'] });
    expect(await shownDead('zombuul')).toBe(true);
    await undoShown();
    expect(await saved('zombuul')).toEqual(ALIVE);
    expect(await shownDead('zombuul')).toBe(false);
    await mark('zombuul'); // and it can happen again
    expect(await saved('zombuul')).toMatchObject({ alive: true, effects: ['D1 appears_dead', 'D1 used'] });
  });

  it('poison or drink afterwards changes nothing anyone can see', async () => {
    await openNight(db, g.gameId);
    await setPoisonOverride(db, g.gameId, id('zombuul'), true);
    expect(await shownDead('zombuul')).toBe(true);
    await toDay();
    expect((await dayView(db, g.gameId))!.impairedSeatIds).toEqual([id('zombuul')]);
    expect(await shownDead('zombuul')).toBe(true);
    expect(await dayView(db, g.gameId)).toMatchObject({ aliveCount: 9 });
    expect(await saved('zombuul')).toMatchObject({ alive: true });
  });

  it('the Storyteller’s own preview of a death by day counts who is really alive', async () => {
    const view = await stView(db, g.gameId);
    expect(daySeatsOf(view).filter(s => s.alive)).toHaveLength(10);
  });
});

describe('the nights after', () => {
  beforeEach(async () => {
    await dayOne();
    await mark('zombuul');
    await openNight(db, g.gameId);
  });
  const listed = async (who: string, about: string) => (await openPrompt(db, g.seatOf(who)))!.players.find(p => p.seatId === id(about))!.alive;

  it('is listed as dead on every phone, its own too', async () => {
    for (const who of ['sailor', 'devilsadvocate', 'gossip', 'zombuul']) expect(await listed(who, 'zombuul')).toBe(false);
    expect(await listed('sailor', 'gossip')).toBe(true);
  });

  it('cannot be chosen where a living player is asked for, with the message a dead player gives', async () => {
    const choose = async (who: string) => errOf(pick('devilsadvocate', who));
    const refused = await choose('zombuul');
    expect(refused).toMatchObject({ code: 'INVALID_TARGETS' });
    await toDay();
    await mark('gossip');
    await openNight(db, g.gameId);
    expect(await choose('gossip')).toEqual(refused);
  });

  it('the Professor may choose it: the one use is spent and nothing happens', async () => {
    expect(await asked('professor')).not.toBe(DECOY); // someone looks dead
    await pick('professor', 'zombuul');
    await confirm('professor');
    expect(await saved('zombuul')).toMatchObject({ alive: true, effects: ['D1 appears_dead', 'D1 used'] });
    await toDay();
    await openNight(db, g.gameId);
    expect(await asked('professor')).toBe(DECOY);
  });

  it('it sleeps after a day somebody died, itself included, and attacks after a quiet one', async () => {
    expect(await asked('zombuul')).toBe(DECOY);
    expect(await row('zombuul')).toBeUndefined();
    await toDay();
    await openNight(db, g.gameId);
    expect(await asked('zombuul')).not.toBe(DECOY);
    await pick('zombuul', 'gossip');
    await confirm('zombuul');
    expect(await saved('gossip')).toMatchObject({ alive: false, deaths: ['N3 demon_kill'] });
    // That death was at night, so the next night it wakes again.
    await toDay();
    await openNight(db, g.gameId);
    expect(await asked('zombuul')).not.toBe(DECOY);
  });

  it('a kill the Storyteller forgot, marked the next day, is last night’s death and not today’s', async () => {
    await toDay();
    await markDeath(db, g.gameId, id('gossip'), { demonKill: true });
    await openNight(db, g.gameId);
    expect(await asked('zombuul')).not.toBe(DECOY);
  });
});

describe('the second, real death, at night: hidden until dawn like any other', () => {
  // Both died on day 1, the Gossip for real. From then on no screen may tell them apart.
  beforeEach(async () => {
    await dayOne();
    await mark('zombuul');
    await mark('gossip');
    await openNight(db, g.gameId);
  });
  const seenOf = async (who: string) => {
    const phone = await phoneView(db, g.seatOf(who));
    const { dead, ghostVoteUsed } = (await tableView(db, g.gameId)).seats[g.seatOf(who).seatNumber - 1];
    return {
      table: { dead, ghostVoteUsed }, life: 'life' in phone && phone.life,
      listed: (await openPrompt(db, g.seatOf('sailor')))!.players.find(p => p.seatId === id(who))!.alive,
      ownList: (await openPrompt(db, g.seatOf(who)))!.players.find(p => p.isYou)!.alive,
      refused: await errOf(pick('devilsadvocate', who)),
    };
  };
  const bothDead = async () => {
    const seen = await seenOf('zombuul');
    expect(seen).toEqual(await seenOf('gossip'));
    expect(seen).toMatchObject({ table: { dead: true }, life: { dead: true }, listed: false, ownList: false, refused: { code: 'INVALID_TARGETS' } });
  };

  it('marked by hand, and undone', async () => {
    await bothDead();
    await mark('zombuul');
    expect(await saved('zombuul')).toMatchObject({ alive: false, deaths: ['D1 other', 'N2 other'] });
    await bothDead();
    await undoDeath(db, g.gameId, (await stSeat('zombuul')).undoableDeathId!);
    expect(await saved('zombuul')).toMatchObject({ alive: true, deaths: ['D1 other'], effects: ['D1 appears_dead', 'D1 used'] });
    expect(await stSeat('zombuul')).toMatchObject({ isAlive: true, looksDead: true });
    await bothDead();
  });

  it('by a confirmed step, and undone', async () => {
    await pick('assassin', 'zombuul');
    await confirm('assassin');
    expect(await saved('zombuul')).toMatchObject({ alive: false, deaths: ['D1 other', 'N2 ability'] });
    await bothDead();
    await undoGenericStep(db, g.gameId, id('assassin'));
    expect(await saved('zombuul')).toMatchObject({ alive: true, deaths: ['D1 other'] });
    await bothDead();
    await confirm('assassin');
    await toDay();
    expect(await shownDead('zombuul')).toBe(true);
  });
});

describe('the first death, at night', () => {
  beforeEach(async () => {
    await dayOne();
    await openNight(db, g.gameId);
  });

  it('a step that kills it: nothing shows before dawn, and undoing the step removes all three', async () => {
    await pick('zombuul', 'zombuul');
    await confirm('zombuul');
    const faked = { alive: true, diedIn: null, cause: null, deaths: ['N2 demon_kill'], effects: ['N2 appears_dead', 'N2 used'] };
    expect(await saved('zombuul')).toEqual(faked);
    expect((await row('zombuul'))!).toMatchObject({ diedTonight: false, step: { outOfDate: false } });
    expect(await shownDead('zombuul')).toBe(false);
    const phone = await phoneView(db, g.seatOf('zombuul'));
    expect('life' in phone && phone.life.dead).toBe(false);
    expect((await openPrompt(db, g.seatOf('gossip')))!.players.every(p => p.alive)).toBe(true);

    await undoGenericStep(db, g.gameId, id('zombuul'));
    expect(await saved('zombuul')).toEqual(ALIVE);
    await confirm('zombuul');
    expect(await saved('zombuul')).toEqual(faked);
    await toDay();
    expect(await shownDead('zombuul')).toBe(true);
    expect((await dayView(db, g.gameId))!).toMatchObject({ aliveCount: 9, diedLastNightSeatIds: [id('zombuul')] });
  });

  it('marked by hand: the same, and a second mark the same night is real', async () => {
    await mark('zombuul');
    expect(await saved('zombuul')).toMatchObject({ alive: true, deaths: ['N2 other'], effects: ['N2 appears_dead', 'N2 used'] });
    expect(await shownDead('zombuul')).toBe(false);
    expect((await row('zombuul'))!.worked).toBe(true);
    await mark('zombuul');
    expect(await saved('zombuul')).toMatchObject({ alive: false, deaths: ['N2 other', 'N2 other'] });
    await undoDeath(db, g.gameId, (await stSeat('zombuul')).undoableDeathId!);
    await undoDeath(db, g.gameId, (await stSeat('zombuul')).undoableDeathId!);
    expect(await saved('zombuul')).toEqual(ALIVE);
  });

  it('poisoned that night, even by the Storyteller’s own call, it dies for real', async () => {
    await setPoisonOverride(db, g.gameId, id('zombuul'), true);
    await mark('zombuul');
    expect(await saved('zombuul')).toMatchObject({ alive: false, deaths: ['N2 other'], effects: [] });
  });

  it('made drunk by a confirmed step, it dies for real', async () => {
    await pick('sailor', 'zombuul');
    await confirmStep(db, g.gameId, { seatId: id('sailor'), result: {
      outcome: 'recorded', deaths: [], effects: [{ seatId: id('zombuul'), effect: 'drunk', endsPhase: 'D2' }], revivals: [], roleChanges: [], infoFor: [],
    } });
    await mark('zombuul');
    expect(await saved('zombuul')).toMatchObject({ alive: false, effects: [] });
  });

  it('a kill of itself it never confirmed leaves nothing behind at dawn, not even the spent ability', async () => {
    await pick('zombuul', 'zombuul');
    await toDay();
    expect(await saved('zombuul')).toEqual(ALIVE);
  });
});

it('evil has not won with two living players in sight while the Zombuul and two others are really alive', async () => {
  await dayOne();
  for (const who of ['zombuul', 'sailor', 'innkeeper', 'professor', 'chambermaid', 'gossip', 'pacifist', 'devilsadvocate']) await mark(who);
  expect((await dayView(db, g.gameId))!.aliveCount).toBe(2);
  expect((await winSuggestion(db, g.gameId)).win).toBeNull();
  await mark('assassin');
  expect((await winSuggestion(db, g.gameId)).win).toMatchObject({ team: 'evil' });
});

it('online: it cannot nominate from its phone, and votes on its turn with its ghost vote, once', async () => {
  await dayOne(TEN, { playMode: 'online' });
  await mark('zombuul');
  expect(await errOf(nominateFromPhone(db, g.seatOf('zombuul'), id('sailor')))).toMatchObject({ message: 'Dead players cannot nominate' });
  const start = new Date('2026-12-16T20:00:00Z');
  const { nominationId } = await addNomination(db, g.gameId, id('sailor'), id('assassin')); // the Zombuul sits next, so it votes first
  await startVote(db, g.gameId, nominationId, { now: start });
  await castVote(db, g.seatOf('zombuul'), nominationId, true, { now: new Date(start.getTime() + 1000) });
  expect((await db.query('select voted_yes, was_ghost_vote from votes where voter_id = $1', [player('zombuul')])).rows).toEqual([{ voted_yes: true, was_ghost_vote: true }]);
  expect((await tableView(db, g.gameId)).seats[9]).toMatchObject({ dead: true, ghostVoteUsed: true });
});

describe('a Lunatic who thinks they are the Zombuul', () => {
  // 8 players, 5/1/1/1.
  const CAST = ['sailor', 'innkeeper', 'professor', 'fool', 'gossip', 'lunatic', 'assassin', 'po'];
  beforeEach(() => dayOne(CAST, { drunkShown: 'zombuul' }));

  it('is asked after a quiet day, and nothing comes of the choice', async () => {
    await openNight(db, g.gameId);
    await pick('lunatic', 'gossip');
    expect((await row('zombuul'))!.step).toMatchObject({ prefill: { outcome: 'no_action', deaths: [], effects: [] }, choices: [] });
    await confirm('lunatic').catch(() => undefined);
    expect(await saved('gossip')).toEqual(ALIVE);
  });

  it('gets the decoy after a death, like the real one, and then keeps nobody waiting', async () => {
    await mark('gossip');
    await openNight(db, g.gameId);
    expect(await asked('lunatic')).toBe(DECOY);
    expect(await asked('po')).not.toBe(DECOY);
    expect(await row('zombuul')).toBeUndefined();
  });

  it('dies for real the first time', async () => {
    await mark('lunatic');
    expect(await saved('lunatic')).toMatchObject({ alive: false, effects: [] });
  });
});

describe('the SQL for who looks alive', () => {
  it('takes a plain table alias only', async () => {
    for (const alias of ['s', 'seats', 'my_seat2']) expect(publiclyAliveSql(alias)).toContain(`${alias}.is_alive`);
    for (const alias of ['', 'S', '2s', 's.x', 's; drop table seats', 's)--', '"s"', 's s']) {
      expect(() => publiclyAliveSql(alias)).toThrow('alias');
      expect(() => appearsDeadSql(alias)).toThrow('alias');
    }
  });

  it('goes by the seat and the effect together', async () => {
    await dayOne();
    await mark('zombuul');
    await mark('gossip');
    const { rows } = await db.query<{ id: string }>(`select s.id from seats s where s.game_id = $1 and ${publiclyAliveSql('s')} order by s.seat_number`, [g.gameId]);
    expect(rows.map(r => r.id)).toEqual(TEN.filter(c => c !== 'zombuul' && c !== 'gossip').map(id));
    expect((await loadActiveEffects(db, g.gameId, 'D9')).map(e => e.effect).sort()).toEqual(['appears_dead', 'used']);
  });
});
