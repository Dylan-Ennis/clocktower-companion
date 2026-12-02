import { createTestDb } from '@/server/testDb';
import { addNomination, dayView, deleteNomination, execute, markDeath, recordSlayerShot, recordVirgin, setGhostVote, setLoggingLevel, setVotes, undoDeath } from '@/server/day';
import { executedToday, openNight } from '@/server/night';
import { toDay1, toDay2 } from '@/server/dayTestKit';
import type { StartedGame } from '@/server/nightTestKit';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);
const id = (c: string) => g.seatOf(c).id;
const nominate = async (by: string, of: string) => (await addNomination(db, g.gameId, id(by), id(of))).nominationId;
const view = async () => (await dayView(db, g.gameId))!;
const nom = async (nominationId: string) => (await view()).nominations.find(n => n.id === nominationId)!;
const seatRow = async (c: string) =>
  (await db.query<{ ghost_vote_used: boolean }>('select ghost_vote_used from seats where id = $1', [id(c)])).rows[0];

beforeEach(async () => {
  db = await createTestDb();
  g = await toDay1(db);
});

describe('nominations', () => {
  it('records the threshold from the living players', async () => {
    const n = await nominate('chef', 'imp');
    expect(await nom(n)).toMatchObject({ nominatorSeatId: id('chef'), nomineeSeatId: id('imp'), voteCount: 0, threshold: 6, aliveCount: 11, onTheBlock: false, executed: false });
    expect(await view()).toMatchObject({ phase: 'D1', aliveCount: 11, threshold: 6, loggingLevel: 'light', executionDone: false });
  });

  it('enforces one nomination per nominator and per nominee each day', async () => {
    await nominate('chef', 'imp');
    expect((await errOf(addNomination(db, g.gameId, id('chef'), id('mayor'))))?.code).toBe('BAD_REQUEST');
    expect((await errOf(addNomination(db, g.gameId, id('mayor'), id('imp'))))?.code).toBe('BAD_REQUEST');
  });

  it('refuses a dead nominator, and anything at night', async () => {
    await db.query('update seats set is_alive = false where id = $1', [id('chef')]);
    expect((await errOf(addNomination(db, g.gameId, id('chef'), id('imp'))))?.code).toBe('BAD_REQUEST');
    const { openNight } = await import('@/server/night');
    await openNight(db, g.gameId);
    expect((await errOf(addNomination(db, g.gameId, id('mayor'), id('imp'))))?.code).toBe('INVALID_STATE');
    expect(await dayView(db, g.gameId)).toBeNull();
  });
});

describe('votes and the block (Review Focus 1)', () => {
  it('follows the highest count, with a tie meaning nobody', async () => {
    const a = await nominate('chef', 'imp');
    await setVotes(db, g.gameId, a, { count: 6 });
    expect((await nom(a)).onTheBlock).toBe(true);
    const b = await nominate('mayor', 'saint');
    await setVotes(db, g.gameId, b, { count: 7 });
    expect((await nom(a)).onTheBlock).toBe(false);
    expect((await nom(b)).onTheBlock).toBe(true);
    await setVotes(db, g.gameId, b, { count: 6 });
    expect([(await nom(a)).onTheBlock, (await nom(b)).onTheBlock]).toEqual([false, false]);
    await deleteNomination(db, g.gameId, b);
    expect((await nom(a)).onTheBlock).toBe(true);
    expect((await errOf(setVotes(db, g.gameId, a, { count: 12 })))?.code).toBe('BAD_REQUEST');
  });
});

describe('the full logging level and ghost votes', () => {
  it('records each vote and uses a dead player’s ghost vote', async () => {
    await toDay2(db, g, 'chef');
    await setLoggingLevel(db, g.gameId, 'full');
    expect((await view()).loggingLevel).toBe('full');
    expect((await view()).diedLastNightSeatIds).toEqual([id('chef')]);

    const n = await nominate('mayor', 'imp');
    const yes = ['washerwoman', 'slayer', 'virgin', 'empath', 'mayor', 'chef'].map(id);
    await setVotes(db, g.gameId, n, { yesSeatIds: yes });
    expect(await nom(n)).toMatchObject({ voteCount: 6, threshold: 5, onTheBlock: true });
    expect((await nom(n)).yesSeatIds?.sort()).toEqual([...yes].sort());
    const { rows } = await db.query<{ voted_yes: boolean; was_ghost_vote: boolean }>('select voted_yes, was_ghost_vote from votes where nomination_id = $1', [n]);
    expect(rows).toHaveLength(11);
    expect(rows.filter(r => r.was_ghost_vote)).toHaveLength(1);
    expect((await seatRow('chef')).ghost_vote_used).toBe(true);

    await setVotes(db, g.gameId, n, { yesSeatIds: yes.slice(0, 5) });
    expect((await seatRow('chef')).ghost_vote_used).toBe(false);

    await setVotes(db, g.gameId, n, { yesSeatIds: yes });
    const m = await nominate('slayer', 'saint');
    expect((await errOf(setVotes(db, g.gameId, m, { yesSeatIds: [id('chef')] })))?.code).toBe('BAD_REQUEST');
  });

  it('lets the Storyteller mark a ghost vote by hand', async () => {
    await setGhostVote(db, g.gameId, id('chef'), true);
    expect((await seatRow('chef')).ghost_vote_used).toBe(true);
    await setGhostVote(db, g.gameId, id('chef'), false);
    expect((await seatRow('chef')).ghost_vote_used).toBe(false);
  });
});

describe('executions (Review Focus 2)', () => {
  const putOnBlock = async (by: string, of: string) => {
    const n = await nominate(by, of);
    await setVotes(db, g.gameId, n, { count: 6 });
    return n;
  };
  const seatState = async (c: string) =>
    (await db.query<{ is_alive: boolean; death_cause: string | null; current_character_id: string }>(
      'select is_alive, death_cause, current_character_id from seats where id = $1', [id(c)])).rows[0];

  it('executes the player on the block once a day, and undo allows it again', async () => {
    const n = await putOnBlock('chef', 'mayor');
    await execute(db, g.gameId, n, { scarletWomanTakesOver: false });
    expect(await seatState('mayor')).toMatchObject({ is_alive: false, death_cause: 'execution' });
    expect(await nom(n)).toMatchObject({ executed: true });
    expect((await view()).executionDone).toBe(true);
    expect((await errOf(execute(db, g.gameId, n, { scarletWomanTakesOver: false })))?.code).toBe('INVALID_STATE');
    const [death] = (await view()).deathsToday;
    await undoDeath(db, g.gameId, death.deathId);
    expect(await seatState('mayor')).toMatchObject({ is_alive: true, death_cause: null });
    expect((await view()).executionDone).toBe(false);
    await execute(db, g.gameId, n, { scarletWomanTakesOver: false });
    expect((await seatState('mayor')).is_alive).toBe(false);
  });

  it('refuses to execute someone not on the block', async () => {
    const n = await nominate('chef', 'mayor');
    expect((await errOf(execute(db, g.gameId, n, { scarletWomanTakesOver: false })))?.code).toBe('INVALID_STATE');
  });

  it('the Virgin executes a Townsfolk nominator, and that is the day’s execution', async () => {
    const n = await nominate('washerwoman', 'virgin');
    expect((await nom(n)).virgin).toEqual({ triggers: true, registrationPossible: false, recorded: null });
    await recordVirgin(db, g.gameId, n, true);
    expect(await seatState('washerwoman')).toMatchObject({ is_alive: false, death_cause: 'virgin_trigger' });
    expect((await nom(n)).virgin?.recorded).toBe('virgin_triggered');
    const m = await putOnBlock('chef', 'mayor');
    expect((await errOf(execute(db, g.gameId, m, { scarletWomanTakesOver: false })))?.code).toBe('INVALID_STATE');
    expect(await executedToday(db, g.gameId, 2)).toBe(true);
  });

  it('a Slayer shot on the Imp kills it', async () => {
    await recordSlayerShot(db, g.gameId, { shooterSeatId: id('slayer'), targetSeatId: id('imp'), hit: true, scarletWomanTakesOver: false });
    expect(await seatState('imp')).toMatchObject({ is_alive: false, death_cause: 'slayer_shot' });
    const { rows } = await db.query<{ result: string }>(`select result::text as result from day_abilities where game_id = $1`, [g.gameId]);
    expect(rows).toEqual([{ result: 'slayer_hit' }]);
    expect((await view()).slayerUsedSeatIds).toEqual([id('slayer')]);
  });

  it('the Scarlet Woman becomes the Imp when the Imp is executed (Review Focus 4)', async () => {
    const n = await putOnBlock('chef', 'imp');
    await execute(db, g.gameId, n, { scarletWomanTakesOver: true });
    expect((await seatState('scarletwoman')).current_character_id).toBe('imp');
    const { rows } = await db.query(`select 1 from role_changes where game_id = $1 and cause = 'scarlet_woman'`, [g.gameId]);
    expect(rows).toHaveLength(1);
    await openNight(db, g.gameId);
    const { rows: [p] } = await db.query<{ title: string; header: string | null }>(
      `select title, header from night_prompts where seat_id = $1 and phase = 'N2'`, [id('scarletwoman')]);
    expect(p).toEqual({ title: 'Choose a player to kill', header: 'You are now the Imp' });
  });

  it('refuses a Scarlet Woman takeover with fewer than 5 alive', async () => {
    for (const c of ['washerwoman', 'slayer', 'virgin', 'chef', 'empath', 'mayor', 'soldier']) {
      await db.query('update seats set is_alive = false where id = $1', [id(c)]);
    }
    const n = await nominate('saint', 'imp');
    await setVotes(db, g.gameId, n, { count: 3 });
    expect((await errOf(execute(db, g.gameId, n, { scarletWomanTakesOver: true })))?.code).toBe('BAD_REQUEST');
  });

  it('marks and undoes another death, even at night', async () => {
    await openNight(db, g.gameId);
    await markDeath(db, g.gameId, id('soldier'));
    expect(await seatState('soldier')).toMatchObject({ is_alive: false, death_cause: 'other' });
    const { rows: [d] } = await db.query<{ id: string }>(`select id from deaths where game_id = $1 and cause = 'other'`, [g.gameId]);
    await undoDeath(db, g.gameId, d.id);
    expect(await seatState('soldier')).toMatchObject({ is_alive: true, death_cause: null });
  });
});
