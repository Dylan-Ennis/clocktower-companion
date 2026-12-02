import { createTestDb } from '@/server/testDb';
import { addNomination, dayView, deleteNomination, setGhostVote, setLoggingLevel, setVotes } from '@/server/day';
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
