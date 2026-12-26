import { createTestDb } from '@/server/testDb';
import type { Db } from '@/server/db';
import { DAY_GAME, toDay1 } from '@/server/dayTestKit';
import type { StartedGame } from '@/server/nightTestKit';
import { dayView, markDeath, recordVirgin, setGhostVote, setVotes } from '@/server/day';
import { castVote, nominateFromPhone, setVoteHand, settleDueVote, startVote } from '@/server/phoneVote';
import { tableView } from '@/server/table';
import { endGame } from '@/server/endGame';
import { stView } from '@/server/stView';
import { VOTE_TURN_MS } from '@/lib/rules/voteClock';

// DAY_GAME seats 1..11: washerwoman slayer virgin chef empath mayor soldier saint poisoner scarletwoman imp
let db: Db;
let g: StartedGame;
const T0 = new Date('2026-12-08T20:00:00Z').getTime();
const at = (ms: number) => new Date(T0 + ms);
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message?: string }) => e);

beforeEach(async () => {
  db = await createTestDb();
  g = await toDay1(db, DAY_GAME, { playMode: 'online' });
});

const seat = (c: string) => g.seatOf(c);
const noms = async () => (await dayView(db, g.gameId))!.nominations;

/** The chef (seat 4) nominates the saint (seat 8) and the vote starts at T0. Order: 9, 10, 11, 1..8. */
async function nominateAndStart() {
  await nominateFromPhone(db, seat('chef'), seat('saint').id);
  const [n] = await noms();
  await startVote(db, g.gameId, n.id, { now: at(0) });
  return n.id;
}
const ORDER = ['poisoner', 'scarletwoman', 'imp', 'washerwoman', 'slayer', 'virgin', 'chef', 'empath', 'mayor', 'soldier', 'saint'];

describe('nominating from the phone', () => {
  it('a living player nominates; the nomination is theirs', async () => {
    await nominateFromPhone(db, seat('chef'), seat('saint').id);
    const [n] = await noms();
    expect(n).toMatchObject({ nominatorSeatId: seat('chef').id, nomineeSeatId: seat('saint').id, voteCount: 0 });
  });

  it('follows the day rules: one nomination each, the dead cannot nominate', async () => {
    await nominateFromPhone(db, seat('chef'), seat('saint').id);
    expect(await errOf(nominateFromPhone(db, seat('chef'), seat('mayor').id))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await errOf(nominateFromPhone(db, seat('empath'), seat('saint').id))).toMatchObject({ code: 'BAD_REQUEST' });
    await markDeath(db, g.gameId, seat('empath').id);
    expect(await errOf(nominateFromPhone(db, seat('empath'), seat('mayor').id))).toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('is only for online games', async () => {
    const db2 = await createTestDb();
    const inPerson = await toDay1(db2);
    expect(await errOf(nominateFromPhone(db2, inPerson.seatOf('chef'), inPerson.seatOf('saint').id))).toMatchObject({ code: 'INVALID_STATE' });
  });
});

describe('voting on the phone', () => {
  it('resolves the Virgin before voting and keeps the vote closed after the nominator is executed', async () => {
    await nominateFromPhone(db, seat('chef'), seat('virgin').id);
    const [n] = await noms();
    await expect(startVote(db, g.gameId, n.id, { now: at(0) })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await recordVirgin(db, g.gameId, n.id, true);
    await expect(startVote(db, g.gameId, n.id, { now: at(0) })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect((await tableView(db, g.gameId, { now: at(0) })).online?.vote).toBeNull();
    expect((await dayView(db, g.gameId))?.executionDone).toBe(true);
  });

  it('can start the vote once the Storyteller rules that the Spy did not register as a Townsfolk', async () => {
    g = await toDay1(db, DAY_GAME.map(c => c === 'scarletwoman' ? 'spy' : c), { playMode: 'online' });
    await nominateFromPhone(db, seat('spy'), seat('virgin').id);
    const [n] = await noms();
    await recordVirgin(db, g.gameId, n.id, false);
    await startVote(db, g.gameId, n.id, { now: at(0) });
    expect((await noms())[0].phoneVote).toBe('open');
  });
  it('goes around the circle from the seat after the nominee, each in turn', async () => {
    const id = await nominateAndStart();
    expect(await errOf(castVote(db, seat('chef'), id, true, { now: at(1000) }))).toMatchObject({ code: 'BAD_REQUEST', message: "It isn't your turn" });
    await castVote(db, seat('poisoner'), id, true, { now: at(1000) });
    expect(await errOf(castVote(db, seat('poisoner'), id, false, { now: at(1500) }))).toMatchObject({ message: "It isn't your turn" });
    await castVote(db, seat('scarletwoman'), id, false, { now: at(2000) });
    const t = await tableView(db, g.gameId, { now: at(2500) });
    expect(t.online?.vote).toMatchObject({
      nomineeSeatNumber: 8, currentSeatNumber: 11, turnEndsAt: at(2000 + VOTE_TURN_MS).toISOString(),
      settled: [{ seatNumber: 9, yes: true }, { seatNumber: 10, yes: false }],
    });
  });

  it('tells the phones who nominated and the whole voting order, nominee last', async () => {
    await nominateAndStart();
    const v = (await tableView(db, g.gameId, { now: at(500) })).online?.vote;
    expect(v?.nominatorSeatNumber).toBe(seat('chef').seatNumber);
    expect(v?.order.slice(0, 3)).toEqual([9, 10, 11]);
    expect(v?.order[v.order.length - 1]).toBe(8);
  });

  it('allows only upcoming voters to signal and never spends a ghost vote on a signal', async () => {
    await markDeath(db, g.gameId, seat('washerwoman').id);
    await markDeath(db, g.gameId, seat('slayer').id);
    await setGhostVote(db, g.gameId, seat('slayer').id, true);
    const id = await nominateAndStart();
    await expect(setVoteHand(db, seat('slayer'), id, true, { now: at(100) })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await setVoteHand(db, seat('washerwoman'), id, true, { now: at(200) });
    await setVoteHand(db, seat('scarletwoman'), id, true, { now: at(300) });
    const vote = async (ms: number) => (await tableView(db, g.gameId, { now: at(ms) })).online?.vote;
    expect(await vote(400)).toMatchObject({ currentSeatNumber: 9, settled: [], raisedSeatNumbers: [10, 1] });
    await castVote(db, seat('poisoner'), id, false, { now: at(500) });
    await castVote(db, seat('scarletwoman'), id, false, { now: at(600) });
    await expect(setVoteHand(db, seat('scarletwoman'), id, true, { now: at(700) })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(await vote(800)).toMatchObject({ currentSeatNumber: 11, raisedSeatNumbers: [1] });
    expect(await vote(600 + 2 * VOTE_TURN_MS + 1)).toMatchObject({ currentSeatNumber: 3, raisedSeatNumbers: [] });
    await settleDueVote(db, g.gameId, { now: at(20 * VOTE_TURN_MS) });
    expect((await noms())[0]).toMatchObject({ voteCount: 0, yesSeatIds: [] });
    expect((await tableView(db, g.gameId)).seats[0].ghostVoteUsed).toBe(false);
    await expect(setVoteHand(db, seat('chef'), id, true, { now: at(21 * VOTE_TURN_MS) })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('closes when everyone has voted: the count, the block and every vote are saved', async () => {
    const id = await nominateAndStart();
    let ms = 0;
    for (const c of ORDER) await castVote(db, seat(c), id, ['poisoner', 'imp', 'chef', 'empath', 'mayor', 'saint'].includes(c), { now: at(ms += 500) });
    const [n] = await noms();
    expect(n).toMatchObject({ voteCount: 6, threshold: 6, onTheBlock: true });
    expect(n.yesSeatIds?.length).toBe(6);
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from votes where nomination_id = $1 and voted_at is not null', [id]);
    expect(rows[0].n).toBe(11);
    expect((await tableView(db, g.gameId, { now: at(ms) })).online?.vote).toBeNull();
  });

  it('a turn that runs out counts as no, and the last one closes the vote on the next look', async () => {
    const id = await nominateAndStart();
    await castVote(db, seat('poisoner'), id, true, { now: at(1000) });
    // Nobody else taps. Every turn has ended 11 turns later.
    const late = at(1000 + 10 * VOTE_TURN_MS + 1);
    expect((await noms())[0].voteCount).toBe(0);
    await settleDueVote(db, g.gameId, { now: late });
    const [n] = await noms();
    expect(n.voteCount).toBe(1);
    expect(n.yesSeatIds).toEqual([seat('poisoner').id]);
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from votes where nomination_id = $1', [id]);
    expect(rows[0].n).toBe(11);
  });

  it('a dead player votes with their ghost vote: yes uses it, no keeps it', async () => {
    await markDeath(db, g.gameId, seat('washerwoman').id);
    await markDeath(db, g.gameId, seat('slayer').id);
    const id = await nominateAndStart();
    let ms = 0;
    for (const c of ORDER) await castVote(db, seat(c), id, c === 'washerwoman', { now: at(ms += 500) });
    const { rows } = await db.query<{ id: string; ghost_vote_used: boolean }>('select id, ghost_vote_used from seats where game_id = $1', [g.gameId]);
    const used = (c: string) => rows.find(r => r.id === seat(c).id)!.ghost_vote_used;
    expect(used('washerwoman')).toBe(true);
    expect(used('slayer')).toBe(false);
  });

  it('a dead player whose ghost vote is gone is skipped', async () => {
    await markDeath(db, g.gameId, seat('washerwoman').id);
    await setGhostVote(db, g.gameId, seat('washerwoman').id, true);
    const id = await nominateAndStart();
    await castVote(db, seat('poisoner'), id, true, { now: at(100) });
    await castVote(db, seat('scarletwoman'), id, true, { now: at(200) });
    await castVote(db, seat('imp'), id, true, { now: at(300) });
    expect((await tableView(db, g.gameId, { now: at(400) })).online?.vote?.currentSeatNumber).toBe(2);
  });

  it('only one vote runs at a time, and only the Storyteller hand-enters votes once it is over', async () => {
    const id = await nominateAndStart();
    await nominateFromPhone(db, seat('empath'), seat('mayor').id);
    const second = (await noms())[1].id;
    expect(await errOf(startVote(db, g.gameId, second, { now: at(100) }))).toMatchObject({ code: 'INVALID_STATE' });
    expect(await errOf(setVotes(db, g.gameId, id, { count: 3 }))).toMatchObject({ code: 'INVALID_STATE' });
    expect(await errOf(startVote(db, g.gameId, id, { now: at(100) }))).toMatchObject({ code: 'INVALID_STATE' });
    await settleDueVote(db, g.gameId, { now: at(20 * VOTE_TURN_MS) });
    await setVotes(db, g.gameId, id, { count: 3 }); // a correction afterwards is fine
    expect((await noms())[0].voteCount).toBe(3);
  });

  it('a vote cannot be cast after it has closed', async () => {
    const id = await nominateAndStart();
    await settleDueVote(db, g.gameId, { now: at(20 * VOTE_TURN_MS) });
    expect(await errOf(castVote(db, seat('poisoner'), id, true, { now: at(20 * VOTE_TURN_MS + 1) }))).toMatchObject({ code: 'INVALID_STATE' });
  });
});

describe('the table, online', () => {
  it('removes the previous candidate from the public block when the Virgin ends nominations', async () => {
    await nominateFromPhone(db, seat('chef'), seat('saint').id);
    await setVotes(db, g.gameId, (await noms())[0].id, { count: 6 });
    expect((await tableView(db, g.gameId)).online?.nominations[0].onTheBlock).toBe(true);
    await nominateFromPhone(db, seat('washerwoman'), seat('virgin').id);
    await recordVirgin(db, g.gameId, (await noms())[1].id, true);
    const online = (await tableView(db, g.gameId)).online!;
    expect(online.executionDone).toBe(true);
    expect(online.nominations[0]).toMatchObject({ voteCount: 6, onTheBlock: false });
    expect(online.nominations[1]).toMatchObject({ voteCount: null, onTheBlock: false });
  });

  it('shows the day\'s nominations to everyone', async () => {
    await nominateFromPhone(db, seat('chef'), seat('saint').id);
    expect((await tableView(db, g.gameId)).online).toEqual({
      nominations: [{ nominatorSeatNumber: 4, nomineeSeatNumber: 8, voteCount: null, onTheBlock: false }],
      vote: null,
      exile: null,
      exiledTodaySeatNumbers: [],
    });
  });

  it('is null in person', async () => {
    const db2 = await createTestDb();
    const inPerson = await toDay1(db2);
    expect((await tableView(db2, inPerson.gameId)).online).toBeNull();
  });
});

describe('ending the game during a phone vote', () => {
  it('leaves every screen working: nothing tries to close the vote afterwards', async () => {
    await nominateAndStart();
    await castVote(db, seat('poisoner'), (await noms())[0].id, true, { now: at(1000) });
    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    const later = { now: at(VOTE_TURN_MS * 30) };
    await expect(settleDueVote(db, g.gameId, later)).resolves.toEqual({ ring: [] });
    await expect(stView(db, g.gameId)).resolves.toBeTruthy();
    expect((await tableView(db, g.gameId, later)).online?.vote ?? null).toBeNull();
  });
});
