// Deaths that belong to no night step: the ones the Storyteller marks by hand, and a Tinker dying
// by its own ability. Where they stand in the night, and who they can happen to.
import { POST } from '@/app/api/games/[gameId]/st/death/route';
import { hashSecret } from '@/server/codes';
import { dayView, markDeath, undoDeath } from '@/server/day';
import type { Db } from '@/server/db';
import { cookieNames } from '@/server/http';
import { dawn, loadNight, loadSnapshot, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { confirmStep, settleSeats, undoGenericStep } from '@/server/steps';
import { stView } from '@/server/stView';
import { tableView } from '@/server/table';
import { createTestDb } from '@/server/testDb';

// 8 players, 5/1/1/1. The Tea Lady sits between the Fool and the Tinker.
const CAST = ['sailor', 'fool', 'tealady', 'tinker', 'pacifist', 'innkeeper', 'mastermind', 'zombuul'];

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
const dayOne = async (cast: string[]) => {
  db = await createTestDb();
  g = await startedGame(db, cast, { scriptId: 'bad-moon-rising' });
  await openNight(db, g.gameId);
  await toDay();
};
const nightTwo = async (cast: string[]) => {
  await dayOne(cast);
  await openNight(db, g.gameId);
};
const mark = (who: string) => markDeath(db, g.gameId, id(who));
const dies = (who: string, by = who) => markDeath(db, g.gameId, id(who), { abilityOfSeatId: id(by) });
const pick = async (who: string, ...targets: string[]) =>
  submitPrompt(db, g.seatOf(who), { promptId: (await openPrompt(db, g.seatOf(who)))!.promptId, targetSeatIds: targets.map(id) });
const row = async (who: string) =>
  (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.seatId === id(who))!;
const confirm = async (who: string, more: object = {}) =>
  confirmStep(db, g.gameId, { seatId: id(who), result: { ...(await row(who)).step!.prefill, ...more } });
const alive = async (who: string) => (await db.query<{ is_alive: boolean }>('select is_alive from seats where id = $1', [id(who)])).rows[0].is_alive;
const deathsOf = async (who: string) => (await db.query(
  `select phase, cause::text as cause, caused_by_player_id, source_character_id, step_action_id from deaths
   where game_id = $1 and player_id = $2 order by created_at`, [g.gameId, player(who)])).rows;
const undoable = async (who: string) => (await stView(db, g.gameId)).seats.find(s => s.id === id(who))!.undoableDeathId;
const placesOf = async (phase: string) => {
  const snapshot = await loadSnapshot(db, g.gameId, phase);
  return (await loadNight(db, g.gameId, phase, snapshot)).steps.map(s => s.actingAs || s.confirmed!.deaths.map(d => `dead ${d.seatId}`).join());
};

describe('a Tinker who dies by its own ability', () => {
  const saved = (phase: string) =>
    ({ phase, cause: 'ability', caused_by_player_id: player('tinker'), source_character_id: 'tinker', step_action_id: null });

  it('by day: saved with its ability as the cause, shown among today’s deaths, and undone there', async () => {
    await dayOne(CAST);
    await mark('tealady');
    await dies('tinker');
    expect(await deathsOf('tinker')).toEqual([saved('D1')]);
    expect(await alive('tinker')).toBe(false);
    expect((await tableView(db, g.gameId)).seats[3].dead).toBe(true);
    const { deathId } = (await dayView(db, g.gameId))!.deathsToday.find(d => d.seatId === id('tinker'))!;
    await undoDeath(db, g.gameId, deathId);
    expect(await deathsOf('tinker')).toEqual([]);
    expect(await alive('tinker')).toBe(true);
  });

  it('by night: the table learns it at dawn, and it can be undone until then', async () => {
    await nightTwo(CAST);
    await mark('tealady');
    await dies('tinker');
    expect(await deathsOf('tinker')).toEqual([saved('N2')]);
    expect((await tableView(db, g.gameId)).seats[3].dead).toBe(false);
    await undoDeath(db, g.gameId, (await undoable('tinker'))!);
    expect(await alive('tinker')).toBe(true);
    await dies('tinker');
    await toDay();
    expect((await tableView(db, g.gameId)).seats[3].dead).toBe(true);
  });

  it('is refused for anyone else, for someone else’s ability, and for the dead', async () => {
    await dayOne(CAST);
    expect(await errOf(dies('pacifist'))).toMatchObject({ code: 'BAD_REQUEST', message: 'Their ability cannot kill them' });
    expect(await errOf(dies('pacifist', 'tinker'))).toMatchObject({ code: 'BAD_REQUEST', message: 'Their ability cannot kill them' });
    expect(await errOf(dies('tinker', 'pacifist'))).toMatchObject({ code: 'BAD_REQUEST' });
    await mark('tinker');
    expect(await errOf(dies('tinker'))).toMatchObject({ message: 'That player is already dead' });
    expect(await deathsOf('pacifist')).toEqual([]);
  });

  it('what keeps others alive keeps the Tinker alive, by day and by night', async () => {
    await dayOne(CAST);
    expect(await errOf(dies('tinker'))).toMatchObject({ code: 'INVALID_STATE', message: 'The Tea Lady’s ability keeps them alive' });
    await mark('tealady');
    await openNight(db, g.gameId);
    await pick('innkeeper', 'tinker', 'pacifist');
    await confirm('innkeeper', { effects: [
      { seatId: id('tinker'), effect: 'safe', endsPhase: 'N2' }, { seatId: id('pacifist'), effect: 'safe', endsPhase: 'N2' },
      { seatId: id('pacifist'), effect: 'drunk', endsPhase: 'D2' },
    ] });
    expect(await errOf(dies('tinker'))).toMatchObject({ message: 'The Innkeeper’s ability keeps them alive' });
    expect(await alive('tinker')).toBe(true);
    // The protection ends with the night.
    await toDay();
    await dies('tinker');
    expect(await alive('tinker')).toBe(false);
  });

  it('by day the Tea Lady looks at the side her neighbours are on now', async () => {
    await dayOne(['sailor', 'goon', 'tealady', 'tinker', 'pacifist', 'innkeeper', 'fool', 'mastermind', 'zombuul']);
    expect((await errOf(dies('tinker')))?.code).toBe('INVALID_STATE');
    await db.query(`update seats set current_alignment = 'evil' where id = $1`, [id('goon')]);
    await dies('tinker');
    expect(await alive('tinker')).toBe(false);
  });

  it('does nothing while the Tinker is poisoned or drunk', async () => {
    await nightTwo(CAST);
    await mark('tealady');
    await setPoisonOverride(db, g.gameId, id('tinker'), true);
    expect(await errOf(dies('tinker'))).toMatchObject({ code: 'INVALID_STATE', message: 'They are poisoned or drunk, so their ability does nothing' });
  });

  it('only the Storyteller may ask for it', async () => {
    await dayOne(CAST);
    await mark('tealady');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ''); // no doorbell
    (globalThis as { __ccDb?: Promise<Db> }).__ccDb = Promise.resolve(db);
    try {
      await db.query('update games set st_code_hash = $2 where id = $1', [g.gameId, hashSecret('st-code')]);
      const post = (cookie: string, body: object) => POST(new Request('http://test/api/death', {
        method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body),
      }), { params: Promise.resolve({ gameId: g.gameId }) });
      const body = { seatId: id('tinker'), abilityOfSeatId: id('tinker') };
      for (const cookie of ['', `${cookieNames.st(g.gameId)}=wrong`]) expect((await post(cookie, body)).status).toBeGreaterThanOrEqual(401);
      expect(await alive('tinker')).toBe(true);
      expect((await post(`${cookieNames.st(g.gameId)}=st-code`, { ...body, abilityOfSeatId: 7 })).status).toBe(400);
      expect((await post(`${cookieNames.st(g.gameId)}=st-code`, body)).status).toBe(200);
      expect(await deathsOf('tinker')).toEqual([saved('D1')]);
    } finally {
      delete (globalThis as { __ccDb?: Promise<Db> }).__ccDb;
      vi.unstubAllEnvs();
    }
  });
});

describe('where a death with no step stands in the night', () => {
  // 8 players, 5/1/1/1.
  const LATE = ['sailor', 'innkeeper', 'professor', 'chambermaid', 'fool', 'tinker', 'assassin', 'shabaloth'];

  it('a mark by hand comes after the Demon, a Tinker’s own death at the Tinker’s place', async () => {
    await nightTwo(LATE);
    await mark('fool');
    await dies('tinker');
    expect(await placesOf('N2')).toEqual([
      'sailor', 'innkeeper', 'shabaloth', `dead ${id('fool')}`, 'assassin', 'professor', 'tinker', `dead ${id('tinker')}`, 'chambermaid',
    ]);
  });

  it('on a night the Demon sleeps, still at the Demon’s place', async () => {
    await dayOne(['sailor', 'innkeeper', 'professor', 'chambermaid', 'fool', 'tinker', 'assassin', 'zombuul']);
    await mark('fool');
    await openNight(db, g.gameId);
    await mark('sailor');
    expect(await placesOf('N2')).toEqual(['sailor', 'innkeeper', `dead ${id('sailor')}`, 'assassin', 'professor', 'tinker', 'chambermaid']);
  });

  it('the seats go by the same places: brought back by the Demon, then marked dead by hand, is dead', async () => {
    await nightTwo(LATE);
    await pick('shabaloth', 'innkeeper', 'professor');
    await confirm('shabaloth');
    await toDay();
    await openNight(db, g.gameId);
    await pick('shabaloth', 'sailor', 'fool');
    await confirm('shabaloth', { revivals: [id('innkeeper')] });
    expect(await alive('innkeeper')).toBe(true);
    await mark('innkeeper');
    await settleSeats(db, g.gameId, [player('innkeeper')]);
    expect(await alive('innkeeper')).toBe(false);
  });
});

describe('a Zombuul marked dead by hand on the night its own step kills it', () => {
  beforeEach(async () => {
    await nightTwo(CAST);
    await pick('zombuul', 'zombuul');
  });
  const marks = async () => (await db.query(`select 1 from status_effects where game_id = $1 and effect = 'appears_dead'`, [g.gameId])).rows.length;

  it('marked first: the step that would fake its death again is refused until the mark is undone', async () => {
    await mark('zombuul');
    expect(await errOf(confirm('zombuul'))).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringContaining('already seemed to die tonight') });
    expect(await deathsOf('zombuul')).toHaveLength(1);
    expect(await marks()).toBe(1);
    await undoDeath(db, g.gameId, (await undoable('zombuul'))!);
    await confirm('zombuul');
    expect(await deathsOf('zombuul')).toHaveLength(1);
    expect([await marks(), await alive('zombuul')]).toEqual([1, true]);
  });

  it('marked after its step: that death is real, and the step can only be undone once the mark is', async () => {
    await confirm('zombuul');
    await mark('zombuul');
    expect([await marks(), await alive('zombuul')]).toEqual([1, false]);
    expect(await errOf(undoGenericStep(db, g.gameId, id('zombuul')))).toMatchObject({ code: 'INVALID_STATE', message: 'Undo their later death first' });
    expect([await marks(), await alive('zombuul')]).toEqual([1, false]);
    await undoDeath(db, g.gameId, (await undoable('zombuul'))!);
    await undoGenericStep(db, g.gameId, id('zombuul'));
    expect(await deathsOf('zombuul')).toEqual([]);
    expect([await marks(), await alive('zombuul')]).toEqual([0, true]);
  });
});
