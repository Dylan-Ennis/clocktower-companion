import { createTestDb } from '@/server/testDb';
import { charactersForScript } from '@/lib/characters';
import { markDeath, setGhostVote, undoDeath } from '@/server/day';
import { toDay1, toDay2 } from '@/server/dayTestKit';
import { endGame } from '@/server/endGame';
import { createGame, joinGame, listSeats } from '@/server/games';
import { createGroup } from '@/server/groups';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { tableByRoomCode, tableView } from '@/server/table';
import type { Db } from '@/server/db';

let db: Db;
beforeEach(async () => { db = await createTestDb(); });

const seatOn = async (g: StartedGame, c: string) =>
  (await tableView(db, g.gameId)).seats.find(s => s.seatNumber === g.seatOf(c).seatNumber)!;

/** Night 2 with the Imp's kill on `victim` confirmed, but no dawn yet. */
async function killTonight(g: StartedGame, victim: string): Promise<void> {
  await openNight(db, g.gameId);
  const imp = g.seatOf('imp');
  const p = (await openPrompt(db, imp))!;
  await submitPrompt(db, imp, { promptId: p.promptId, targetSeatIds: [g.seatOf(victim).id] });
  await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: g.seatOf(victim).id, newImpSeatId: null });
}

describe('tableView', () => {
  it('shows the lobby: who has joined, in seat order, and nothing else', async () => {
    const { groupId } = await createGroup(db, 'G');
    const game = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: 'ST' }, isPractice: true });
    for (const name of ['Ann', 'Ben', 'Cara']) await joinGame(db, { roomCode: game.roomCode, player: { newName: name } });
    const v = await tableView(db, game.gameId);
    expect(v).toMatchObject({ roomCode: game.roomCode, status: 'lobby', phase: null, timer: null, winningTeam: null });
    // The phones' character sheet lists the game's script.
    expect(v.scriptId).toBe('trouble-brewing');
    expect(v.seats).toEqual([
      { seatNumber: 1, name: 'Ann', dead: false, ghostVoteUsed: false },
      { seatNumber: 2, name: 'Ben', dead: false, ghostVoteUsed: false },
      { seatNumber: 3, name: 'Cara', dead: false, ghostVoteUsed: false },
    ]);
    expect(Number.isNaN(Date.parse(v.now))).toBe(false);
  });

  it('shows a night death by day, and whether the ghost vote is used', async () => {
    const g = await toDay1(db);
    await toDay2(db, g, 'chef');
    expect(await seatOn(g, 'chef')).toMatchObject({ dead: true, ghostVoteUsed: false });
    expect(await seatOn(g, 'empath')).toMatchObject({ dead: false, ghostVoteUsed: false });
    await setGhostVote(db, g.gameId, g.seatOf('chef').id, true);
    expect(await seatOn(g, 'chef')).toMatchObject({ dead: true, ghostVoteUsed: true });
    expect((await tableView(db, g.gameId)).phase).toBe('D2');
  });

  it('hides a kill confirmed tonight until dawn', async () => {
    const g = await toDay1(db);
    await killTonight(g, 'chef');
    expect(await seatOn(g, 'chef')).toMatchObject({ dead: false });
    await dawn(db, g.gameId);
    expect(await seatOn(g, 'chef')).toMatchObject({ dead: true });
  });

  it('hides a death the Storyteller marks during the night until dawn', async () => {
    const g = await toDay1(db);
    await openNight(db, g.gameId);
    await markDeath(db, g.gameId, g.seatOf('soldier').id);
    expect(await seatOn(g, 'soldier')).toMatchObject({ dead: false });
    await dawn(db, g.gameId);
    expect(await seatOn(g, 'soldier')).toMatchObject({ dead: true });
  });

  it("never gives away tonight's death through a ghost vote (Review Focus 1)", async () => {
    const g = await toDay1(db);
    await killTonight(g, 'chef');
    await setGhostVote(db, g.gameId, g.seatOf('chef').id, true);
    expect(await seatOn(g, 'chef')).toEqual({ seatNumber: g.seatOf('chef').seatNumber, name: g.seatOf('chef').displayName, dead: false, ghostVoteUsed: false });
    await dawn(db, g.gameId);
    expect(await seatOn(g, 'chef')).toMatchObject({ dead: true, ghostVoteUsed: true });
  });

  it('carries nothing secret', async () => {
    const g = await toDay1(db);
    await toDay2(db, g, 'chef');
    const v = await tableView(db, g.gameId);
    expect(Object.keys(v).sort()).toEqual(['now', 'online', 'phase', 'playMode', 'roomCode', 'scriptId', 'seats', 'status', 'timer', 'winningTeam']);
    for (const s of v.seats) expect(Object.keys(s).sort()).toEqual(['dead', 'ghostVoteUsed', 'name', 'seatNumber']);
    const text = JSON.stringify(v);
    const { rows } = await db.query<{ id: string; player_id: string; channel_key: string }>('select id, player_id, channel_key from seats where game_id = $1', [g.gameId]);
    for (const r of rows) for (const secret of [r.id, r.player_id, r.channel_key]) expect(text).not.toContain(secret);
    const { rows: [keys] } = await db.query<{ st_channel_key: string; table_channel_key: string }>('select st_channel_key, table_channel_key from games where id = $1', [g.gameId]);
    expect(text).not.toContain(keys.st_channel_key);
    expect(text).not.toContain(keys.table_channel_key);
    expect(text).not.toMatch(/channel/i);
    for (const c of charactersForScript('trouble-brewing')) {
      expect(text).not.toMatch(new RegExp(`"${c.id}"`));
      expect(text).not.toContain(c.name);
    }
  });

  it('shows the result once the game has ended', async () => {
    const g = await toDay1(db);
    await toDay2(db, g, 'chef');
    await endGame(db, g.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
    const v = await tableView(db, g.gameId);
    expect(v).toMatchObject({ status: 'ended', winningTeam: 'evil', timer: null });
    expect(v.seats.find(s => s.seatNumber === g.seatOf('chef').seatNumber)).toMatchObject({ dead: true });
    expect(v.seats).toHaveLength(11);
  });

  it('hides nothing once the game is over, even if it ended during a night', async () => {
    const g = await toDay1(db);
    await killTonight(g, 'chef');
    await endGame(db, g.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
    expect(await seatOn(g, 'chef')).toMatchObject({ dead: true });
  });

  it('refuses a game that does not exist', async () => {
    await expect(tableView(db, '00000000-0000-0000-0000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(tableView(db, 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('a 3-player game (Plan 10)', () => {
  it('runs through a night and a dawn, and the table shows its three seats', async () => {
    const g = await startedGame(db, ['chef', 'empath', 'imp']);
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    await openNight(db, g.gameId);
    const v = await tableView(db, g.gameId);
    expect(v.phase).toBe('N2');
    expect(v.seats.map(s => s.seatNumber)).toEqual([1, 2, 3]);
    const { rows: [row] } = await db.query<{ t: number; o: number; m: number; d: number; is_practice: boolean }>(
      'select townsfolk_count as t, outsider_count as o, minion_count as m, demon_count as d, is_practice from games where id = $1', [g.gameId]);
    // The counts saved are the ones actually dealt.
    expect(row).toEqual({ t: 2, o: 0, m: 0, d: 1, is_practice: true });
  });
});

describe('tableByRoomCode', () => {
  it('finds the game by its room code, in any letter case, with the table channel', async () => {
    const g = await toDay1(db);
    const t = (await tableByRoomCode(db, g.roomCode.toLowerCase()))!;
    const { rows: [k] } = await db.query<{ table_channel_key: string }>('select table_channel_key from games where id = $1', [g.gameId]);
    expect(t.channelKey).toBe(k.table_channel_key);
    expect(t.channelKey.length).toBeGreaterThan(30);
    expect(t).toMatchObject({ roomCode: g.roomCode, status: 'in_progress', phase: 'D1' });
    expect(await tableByRoomCode(db, 'ZZZZ')).toBeNull();
  });

  it('keeps showing a finished game, then moves on to the next game with the same code (Review Focus 3)', async () => {
    const g = await toDay1(db);
    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    expect(await tableByRoomCode(db, g.roomCode)).toMatchObject({ status: 'ended', winningTeam: 'good' });

    const { rows: [st] } = await db.query<{ id: string }>(`select id from players where group_id = $1 and display_name = 'ST'`, [g.groupId]);
    const next = await createGame(db, { groupId: g.groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { playerId: st.id }, isPractice: true, previousGameId: g.gameId });
    expect(next.roomCode).toBe(g.roomCode);
    expect(await tableByRoomCode(db, g.roomCode)).toMatchObject({ status: 'lobby', seats: [], winningTeam: null });
    expect(await listSeats(db, next.gameId)).toHaveLength(0);
  });
});

describe('the table hears about public changes', () => {
  it('is rung at dusk, at dawn, on a death and its undo, on a ghost vote and at the end', async () => {
    const g = await toDay1(db);
    const { rows: [k] } = await db.query<{ table_channel_key: string }>('select table_channel_key from games where id = $1', [g.gameId]);
    const key = k.table_channel_key;

    expect((await markDeath(db, g.gameId, g.seatOf('soldier').id)).ring).toContain(key);
    const { rows: [d] } = await db.query<{ id: string }>('select id from deaths where game_id = $1', [g.gameId]);
    expect((await undoDeath(db, g.gameId, d.id)).ring).toContain(key);

    await markDeath(db, g.gameId, g.seatOf('mayor').id);
    expect((await setGhostVote(db, g.gameId, g.seatOf('mayor').id, true)).ring).toContain(key);

    expect((await openNight(db, g.gameId)).ring).toContain(key);
    expect((await dawn(db, g.gameId)).ring).toContain(key);
    expect((await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null })).ring).toContain(key);
  });
});
