import { addNomination, dayView, markDeath, setVotes, undoDeath } from '@/server/day';
import type { Db } from '@/server/db';
import { endGame, winSuggestion } from '@/server/endGame';
import { answerExile, callExile, closeExile, recordExile, undoExile } from '@/server/exile';
import { listSeats } from '@/server/games';
import { dawn, openNight } from '@/server/night';
import { startedGame } from '@/server/nightTestKit';
import { startVote } from '@/server/phoneVote';
import { removePlayingSeat, restorePlayingSeat } from '@/server/playingSeats';
import { stView } from '@/server/stView';
import { tableView } from '@/server/table';
import { createTestDb } from '@/server/testDb';
import { addTraveller } from '@/server/travellers';

let db: Db;
beforeEach(async () => { db = await createTestDb(); });

/** Day 1 with five players and Nora, an evil Traveller: six seats, so an exile needs three. */
async function dayWithTraveller(playMode: 'in_person' | 'online' = 'in_person') {
  const game = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp'], { playMode });
  await openNight(db, game.gameId);
  await dawn(db, game.gameId);
  const { seatId: nora } = await addTraveller(db, game.gameId, { playerName: 'Nora', travellerType: 'thief', alignment: 'evil' });
  const seat = async (id: string) => (await listSeats(db, game.gameId)).find(s => s.id === id)!;
  const row = async () => (await db.query<{ is_alive: boolean; death_cause: string | null; ghost_vote_used: boolean }>(
    'select is_alive, death_cause::text as death_cause, ghost_vote_used from seats where id = $1', [nora])).rows[0];
  const exiles = async () => (await dayView(db, game.gameId))!.exiles;
  return { ...game, nora, seat, row, exiles, chef: game.seatOf('chef'), empath: game.seatOf('empath'), monk: game.seatOf('monk'), imp: game.seatOf('imp') };
}
const record = (travellerSeatId: string, supportCount: number, more: { calledBySeatId?: string; survives?: boolean } = {}) =>
  ({ travellerSeatId, supportCount, calledBySeatId: more.calledBySeatId ?? null, survives: more.survives ?? false });

describe('in person', () => {
  it('exiles at exactly half, as a death of its own kind', async () => {
    const g = await dayWithTraveller();
    await recordExile(db, g.gameId, record(g.nora, 3, { calledBySeatId: g.chef.id }));
    expect(await g.row()).toEqual({ is_alive: false, death_cause: 'exile', ghost_vote_used: false });
    expect(await g.exiles()).toMatchObject([{
      travellerSeatId: g.nora, calledBySeatId: g.chef.id, supportCount: 3, playerCount: 6, needed: 3, outcome: 'passed',
    }]);
    expect((await dayView(db, g.gameId))!.deathsToday).toMatchObject([{ seatId: g.nora, cause: 'exile' }]);
  });

  it('spares them one short of half, or when an ability keeps them alive', async () => {
    const g = await dayWithTraveller();
    await expect(recordExile(db, g.gameId, record(g.nora, 2, { survives: true }))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const { exileId } = await recordExile(db, g.gameId, record(g.nora, 2));
    expect(await g.exiles()).toMatchObject([{ outcome: 'failed' }]);
    await undoExile(db, g.gameId, exileId);
    await recordExile(db, g.gameId, record(g.nora, 4, { survives: true }));
    expect(await g.exiles()).toMatchObject([{ outcome: 'passed_survived' }]);
    expect((await g.row()).is_alive).toBe(true);
    expect((await dayView(db, g.gameId))!.deathsToday).toEqual([]);
  });

  it('counts the dead in the total and spends no ghost vote', async () => {
    const g = await dayWithTraveller();
    await markDeath(db, g.gameId, g.chef.id);
    await markDeath(db, g.gameId, g.empath.id);
    await recordExile(db, g.gameId, record(g.nora, 3, { calledBySeatId: g.chef.id }));
    expect(await g.exiles()).toMatchObject([{ playerCount: 6, needed: 3, outcome: 'passed' }]);
    const { rows } = await db.query('select 1 from seats where game_id = $1 and ghost_vote_used', [g.gameId]);
    expect(rows).toHaveLength(0);
  });

  it('allows one call per Traveller a day, and another the next day', async () => {
    const g = await dayWithTraveller();
    await recordExile(db, g.gameId, record(g.nora, 0));
    await expect(recordExile(db, g.gameId, record(g.nora, 6))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    await recordExile(db, g.gameId, record(g.nora, 6));
    expect(await g.exiles()).toMatchObject([{ outcome: 'passed' }]);
  });

  it('refuses anyone who is not a living, seated Traveller, a wrong count, night and online games', async () => {
    const g = await dayWithTraveller();
    const refused = (input: ReturnType<typeof record>) => expect(recordExile(db, g.gameId, input)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await refused(record(g.chef.id, 3));
    await refused(record('nobody', 3));
    for (const count of [-1, 1.5, 7]) await refused(record(g.nora, count));
    await markDeath(db, g.gameId, g.nora);
    await refused(record(g.nora, 3));
    await removePlayingSeat(db, g.gameId, g.nora);
    await refused(record(g.nora, 3));
    await openNight(db, g.gameId);
    await expect(recordExile(db, g.gameId, record(g.nora, 3))).rejects.toMatchObject({ code: 'INVALID_STATE' });
    const online = await dayWithTraveller('online');
    await expect(recordExile(db, online.gameId, record(online.nora, 3))).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('leaves the execution, the block and the win check alone', async () => {
    const g = await dayWithTraveller();
    const { nominationId } = await addNomination(db, g.gameId, g.chef.id, g.monk.id);
    await setVotes(db, g.gameId, nominationId, { yesSeatIds: [g.chef.id, g.empath.id, g.monk.id] });
    const before = { win: await winSuggestion(db, g.gameId), noms: (await dayView(db, g.gameId))!.nominations };
    expect(before.noms).toMatchObject([{ onTheBlock: true }]);
    await recordExile(db, g.gameId, record(g.nora, 6));
    const after = (await dayView(db, g.gameId))!;
    expect(after.executionDone).toBe(false);
    expect(after.nominations).toEqual(before.noms);
    expect(await winSuggestion(db, g.gameId)).toEqual(before.win);
  });

  it('comes undone from the exile or from its death, until night', async () => {
    const g = await dayWithTraveller();
    const first = await recordExile(db, g.gameId, record(g.nora, 6));
    await undoExile(db, g.gameId, first.exileId);
    expect(await g.exiles()).toEqual([]);
    expect(await g.row()).toMatchObject({ is_alive: true, death_cause: null });
    await recordExile(db, g.gameId, record(g.nora, 6));
    await undoDeath(db, g.gameId, (await dayView(db, g.gameId))!.deathsToday[0].deathId);
    expect(await g.exiles()).toEqual([]);
    expect((await g.row()).is_alive).toBe(true);
    const last = await recordExile(db, g.gameId, record(g.nora, 6));
    const { deathId } = (await dayView(db, g.gameId))!.deathsToday[0];
    await openNight(db, g.gameId);
    await expect(undoExile(db, g.gameId, last.exileId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(undoDeath(db, g.gameId, deathId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });
});

describe('online', () => {
  const live = async (gameId: string) => (await tableView(db, gameId)).online!;

  it('lets the living and the dead call and answer, and counts only support', async () => {
    const g = await dayWithTraveller('online');
    await markDeath(db, g.gameId, g.empath.id);
    await callExile(db, g.gameId, g.nora, { seatId: g.empath.id });
    for (const s of [g.chef, g.empath, await g.seat(g.nora)]) await answerExile(db, s, true);
    await answerExile(db, g.monk, false);
    await answerExile(db, g.chef, false);
    expect((await live(g.gameId)).exile).toEqual({
      travellerSeatNumber: 6, calledBySeatNumber: g.empath.seatNumber, needed: 3, playerCount: 6,
      supportSeatNumbers: [g.empath.seatNumber, 6], answeredSeatNumbers: [g.empath.seatNumber, 6, g.monk.seatNumber, g.chef.seatNumber],
    });
    await answerExile(db, g.monk, true);
    await closeExile(db, g.gameId, false);
    expect(await g.exiles()).toMatchObject([{ supportCount: 3, outcome: 'passed' }]);
    expect(await g.row()).toEqual({ is_alive: false, death_cause: 'exile', ghost_vote_used: false });
    expect(await live(g.gameId)).toMatchObject({ exile: null, exiledTodaySeatNumbers: [6] });
    // Calling one isn't a nomination.
    await expect(addNomination(db, g.gameId, g.chef.id, g.imp.id)).resolves.toBeDefined();
  });

  it('takes one of two calls made at once', async () => {
    const g = await dayWithTraveller('online');
    const calls = await Promise.allSettled([g.chef, g.monk].map(s => callExile(db, g.gameId, g.nora, { seatId: s.id })));
    expect(calls.filter(c => c.status === 'fulfilled')).toHaveLength(1);
    expect(calls.find(c => c.status === 'rejected')).toMatchObject({ reason: { code: 'INVALID_STATE' } });
  });

  it('never overlaps a nomination vote, and is only for online games', async () => {
    const g = await dayWithTraveller('online');
    const { nominationId } = await addNomination(db, g.gameId, g.chef.id, g.imp.id);
    await callExile(db, g.gameId, g.nora, 'st');
    await expect(startVote(db, g.gameId, nominationId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await closeExile(db, g.gameId, false);
    await startVote(db, g.gameId, nominationId);
    const { seatId: tess } = await addTraveller(db, g.gameId, { playerName: 'Tess', alignment: 'good' });
    await expect(callExile(db, g.gameId, tess, 'st')).rejects.toMatchObject({ code: 'INVALID_STATE' });
    const inPerson = await dayWithTraveller();
    await expect(callExile(db, inPerson.gameId, inPerson.nora, 'st')).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('holds the night back until it is closed', async () => {
    const g = await dayWithTraveller('online');
    await callExile(db, g.gameId, g.nora, 'st');
    await expect(openNight(db, g.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE', message: 'Close the exile first' });
    await closeExile(db, g.gameId, false);
    await openNight(db, g.gameId);
    expect((await live(g.gameId)).exile).toBeNull();
  });

  it('lets the game end part-way, with every screen still working', async () => {
    const g = await dayWithTraveller('online');
    await callExile(db, g.gameId, g.nora, 'st');
    await answerExile(db, g.chef, true);
    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    const { rows } = await db.query('select outcome, support_count from exiles where game_id = $1', [g.gameId]);
    expect(rows).toEqual([{ outcome: 'cancelled', support_count: 1 }]);
    expect((await live(g.gameId)).exile).toBeNull();
    expect((await stView(db, g.gameId)).game.status).toBe('ended');
    await expect(answerExile(db, g.chef, true)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('is cancelled when the Traveller leaves or dies another way, and can then be called again', async () => {
    const g = await dayWithTraveller('online');
    await callExile(db, g.gameId, g.nora, 'st');
    await markDeath(db, g.gameId, g.nora);
    expect(await g.exiles()).toMatchObject([{ outcome: 'cancelled' }]);
    await undoDeath(db, g.gameId, (await dayView(db, g.gameId))!.deathsToday[0].deathId);
    await callExile(db, g.gameId, g.nora, 'st');
    await removePlayingSeat(db, g.gameId, g.nora);
    expect((await g.exiles()).map(e => e.outcome)).toEqual(['cancelled', 'cancelled']);
    expect((await live(g.gameId)).exile).toBeNull();
  });

  it('drops the support of a player who leaves, and keeps the number needed', async () => {
    const g = await dayWithTraveller('online');
    await callExile(db, g.gameId, g.nora, 'st');
    for (const s of [g.chef, g.monk, g.empath]) await answerExile(db, s, true);
    await removePlayingSeat(db, g.gameId, g.monk.id);
    expect((await live(g.gameId)).exile).toMatchObject({ needed: 3, supportSeatNumbers: [g.chef.seatNumber, g.empath.seatNumber] });
    await closeExile(db, g.gameId, false);
    expect(await g.exiles()).toMatchObject([{ supportCount: 2, needed: 3, outcome: 'failed' }]);
  });

  it("doesn't count a removed player again when they return", async () => {
    const g = await dayWithTraveller('online');
    await callExile(db, g.gameId, g.nora, 'st');
    await answerExile(db, g.monk, true);
    await removePlayingSeat(db, g.gameId, g.monk.id);
    await restorePlayingSeat(db, g.gameId, g.monk.id);
    expect((await live(g.gameId)).exile).toMatchObject({ supportSeatNumbers: [], answeredSeatNumbers: [] });
  });

  it('refuses to close when the count changed what the button said', async () => {
    const g = await dayWithTraveller('online');
    await callExile(db, g.gameId, g.nora, 'st');
    for (const s of [g.chef, g.monk, g.empath]) await answerExile(db, s, true);
    await expect(closeExile(db, g.gameId, false, false)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect((await g.row()).is_alive).toBe(true);
    await closeExile(db, g.gameId, true, true);
    expect(await g.exiles()).toMatchObject([{ outcome: 'passed_survived' }]);
    expect((await g.row()).is_alive).toBe(true);
  });

  it('can be undone while open or after it passed, answers and all', async () => {
    const g = await dayWithTraveller('online');
    for (const close of [false, true]) {
      await callExile(db, g.gameId, g.nora, 'st');
      for (const s of [g.chef, g.monk, g.empath]) await answerExile(db, s, true);
      if (close) await closeExile(db, g.gameId, false, true);
      await undoExile(db, g.gameId, (await g.exiles())[0].id);
      expect(await g.exiles()).toEqual([]);
      expect((await g.row()).is_alive).toBe(true);
      expect((await db.query('select 1 from exile_supports')).rows).toHaveLength(0);
    }
  });

  it('never tells the table whose side the Traveller is on', async () => {
    const g = await dayWithTraveller('online');
    await callExile(db, g.gameId, g.nora, 'st');
    expect(JSON.stringify(await tableView(db, g.gameId))).not.toMatch(/alignment|evil/i);
  });
});
