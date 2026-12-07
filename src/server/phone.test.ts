import { createTestDb } from '@/server/testDb';
import { createGroup } from '@/server/groups';
import { createGame, joinGame, listSeats, type SeatRow } from '@/server/games';
import { saveSetup, startGame, resendRole } from '@/server/setup';
import { phoneView, revealNext } from '@/server/phone';
import { openNight } from '@/server/night';
import { tableView } from '@/server/table';
import { charactersForScript } from '@/lib/characters';
import type { Db } from '@/server/db';

let db: Db;
let gameId: string;
let seats: SeatRow[];
const CHARS = ['washerwoman', 'fortuneteller', 'empath', 'drunk', 'saint', 'baron', 'imp'];

beforeEach(async () => {
  db = await createTestDb();
  const { groupId } = await createGroup(db, 'G');
  const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 7, storyteller: { newName: 'ST' }, isPractice: false });
  gameId = g.gameId;
  for (const n of ['A', 'B', 'C', 'D', 'E', 'F', 'G']) await joinGame(db, { roomCode: g.roomCode, player: { newName: n } });
  seats = await listSeats(db, gameId);
});

const setUp = () => saveSetup(db, gameId, {
  assignments: CHARS.map((characterId, i) => ({ seatId: seats[i].id, characterId })),
  drunkShownCharacterId: 'monk', bluffs: ['chef', 'mayor', 'soldier'], redHerringSeatId: seats[0].id,
});

describe('phoneView', () => {
  it('shows the lobby before the game starts, even after setup', async () => {
    expect(await phoneView(db, seats[0])).toEqual({ screen: 'lobby', displayName: 'A', seatNumber: 1 });
    await setUp();
    expect((await phoneView(db, seats[0])).screen).toBe('lobby');
  });
  it('reveal_ready after start, waiting after the reveal', async () => {
    await setUp();
    await startGame(db, gameId);
    expect(await phoneView(db, seats[0])).toMatchObject({ screen: 'reveal_ready', displayName: 'A', life: { dead: false, ghostVoteUsed: false }, phase: 'N1' });
    await revealNext(db, seats[0]);
    expect(await phoneView(db, seats[0])).toMatchObject({ screen: 'waiting', displayName: 'A', life: { dead: false, ghostVoteUsed: false }, phase: 'N1' });
  });
  it('never contains any character id or name', async () => {
    await setUp();
    for (const step of ['before', 'after'] as const) {
      if (step === 'after') await startGame(db, gameId);
      for (const s of seats) {
        const text = JSON.stringify(await phoneView(db, s)).toLowerCase();
        for (const c of charactersForScript('trouble-brewing')) {
          expect(text).not.toContain(`"${c.id}"`);
          expect(text).not.toContain(c.name.toLowerCase());
        }
      }
    }
  });
});

describe('revealNext', () => {
  it('reveals the role once', async () => {
    await setUp();
    await startGame(db, gameId);
    expect(await revealNext(db, seats[0])).toEqual({
      kind: 'role', characterName: 'Washerwoman', team: 'townsfolk', abilityText: expect.any(String),
    });
    expect(await revealNext(db, seats[0])).toBeNull();
  });
  it('the Drunk sees their shown Townsfolk', async () => {
    await setUp();
    await startGame(db, gameId);
    expect(await revealNext(db, seats[3])).toMatchObject({ kind: 'role', characterName: 'Monk', team: 'townsfolk' });
  });
  it('two concurrent reveals return exactly one card', async () => {
    await setUp();
    await startGame(db, gameId);
    const results = await Promise.all([revealNext(db, seats[1]), revealNext(db, seats[1])]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
  it('nothing to reveal before the start', async () => {
    expect(await revealNext(db, seats[0])).toBeNull();
  });
  it('a re-sent role can be revealed once more', async () => {
    await setUp();
    await startGame(db, gameId);
    await revealNext(db, seats[5]);
    await resendRole(db, gameId, seats[5].id);
    expect((await phoneView(db, seats[5])).screen).toBe('reveal_ready');
    expect(await revealNext(db, seats[5])).toMatchObject({ kind: 'role_reminder', characterName: 'Baron', team: 'minion' });
    expect(await revealNext(db, seats[5])).toBeNull();
  });
});

describe('evil team info on the role card (7+ players)', () => {
  it('Minions learn their Demon and the Demon its Minions and bluffs, on the role card itself', async () => {
    await setUp();
    await startGame(db, gameId);
    const baron = await revealNext(db, seats[5]);
    expect(baron).toMatchObject({ kind: 'role', characterName: 'Baron', teamInfo: 'Your Demon is G.' });
    const imp = await revealNext(db, seats[6]);
    expect(imp).toMatchObject({ kind: 'role', characterName: 'Imp' });
    expect(imp && 'teamInfo' in imp ? imp.teamInfo : '').toMatch(/^Your Minions: F\. Three characters not in play: Chef, Mayor, Soldier\.$/);
    // One card each: nothing else waits behind it.
    expect(await revealNext(db, seats[5])).toBeNull();
    expect(await revealNext(db, seats[6])).toBeNull();
  });
  it('a re-sent role shows the team info again (the card may have timed out)', async () => {
    await setUp();
    await startGame(db, gameId);
    await revealNext(db, seats[5]);
    await revealNext(db, seats[6]);
    await resendRole(db, gameId, seats[5].id);
    await resendRole(db, gameId, seats[6].id);
    expect(await revealNext(db, seats[5])).toMatchObject({ kind: 'role_reminder', characterName: 'Baron', teamInfo: 'Your Demon is G.' });
    const imp = await revealNext(db, seats[6]);
    expect(imp && 'teamInfo' in imp ? imp.teamInfo : '').toMatch(/^Your Minions: F\./);
  });
  it('a reminder after a change of character leaves the old team info out', async () => {
    await setUp();
    await startGame(db, gameId);
    await revealNext(db, seats[5]);
    // The Baron became the Imp (say, after a starpass).
    await db.query(`update seats set current_character_id = 'imp' where id = $1`, [seats[5].id]);
    await resendRole(db, gameId, seats[5].id);
    expect(await revealNext(db, seats[5])).not.toHaveProperty('teamInfo');
  });
  it('good players get no team info', async () => {
    await setUp();
    await startGame(db, gameId);
    expect(await revealNext(db, seats[0])).not.toHaveProperty('teamInfo');
  });
  it('under 7 players there is none (official rule)', async () => {
    const { groupId } = await createGroup(db, 'Small');
    const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: 'ST' }, isPractice: true });
    for (const n of ['A', 'B', 'C', 'D', 'E']) await joinGame(db, { roomCode: g.roomCode, player: { newName: n } });
    const small = await listSeats(db, g.gameId);
    await saveSetup(db, g.gameId, {
      assignments: ['chef', 'empath', 'monk', 'poisoner', 'imp'].map((characterId, i) => ({ seatId: small[i].id, characterId })),
      drunkShownCharacterId: null, bluffs: [], redHerringSeatId: null,
    });
    await startGame(db, g.gameId);
    expect(await revealNext(db, small[3])).not.toHaveProperty('teamInfo');
    expect(await revealNext(db, small[4])).not.toHaveProperty('teamInfo');
  });
});

describe('the finished game points to the next one', () => {
  it('shows nothing until the Storyteller makes the next game with the same code', async () => {
    await setUp();
    await startGame(db, gameId);
    await db.query(`update games set status = 'ended', ended_at = now(), winning_team = 'good' where id = $1`, [gameId]);
    expect(await phoneView(db, seats[0])).toMatchObject({ screen: 'ended', nextRoomCode: null });
    const { rows: [g] } = await db.query<{ group_id: string; room_code: string; st: string }>(
      'select group_id, room_code, storyteller_player_id as st from games where id = $1', [gameId]);
    await createGame(db, { groupId: g.group_id, scriptId: 'trouble-brewing', playerCount: 7, storyteller: { playerId: g.st }, isPractice: false, previousGameId: gameId });
    expect(await phoneView(db, seats[0])).toMatchObject({ screen: 'ended', nextRoomCode: g.room_code });
  });
});

describe('the phase on every phone', () => {
  it('is the same public phase on every phone: night 1, then day 1', async () => {
    await setUp();
    await startGame(db, gameId);
    for (const s of seats) await revealNext(db, s);
    expect(new Set(await Promise.all(seats.map(async s => (await phoneView(db, s) as { phase?: string }).phase)))).toEqual(new Set(['N1']));
    await db.query(`update games set current_phase = 'D1' where id = $1`, [gameId]);
    expect(await phoneView(db, seats[0])).toMatchObject({ screen: 'waiting', phase: 'D1' });
  });
});

describe('the table on every phone (Plan 10)', () => {
  const sameTable = async (seat: SeatRow, screen: string) => {
    const v = await phoneView(db, seat);
    expect(v.screen).toBe(screen);
    // The same as the public table, apart from the clock reading taken when each was built.
    const mine = { ...(v as { table: Awaited<ReturnType<typeof tableView>> }).table, now: '' };
    expect(mine).toEqual({ ...(await tableView(db, gameId)), now: '' });
    expect(v).toMatchObject({ seatNumber: seat.seatNumber });
    return mine;
  };

  it('is the public table, the same on every phone, on all three in-game screens', async () => {
    await setUp();
    await startGame(db, gameId);
    // Before the tap, after it, and with a night prompt waiting.
    await sameTable(seats[0], 'reveal_ready');
    for (const s of seats) await revealNext(db, s);
    const a = await sameTable(seats[0], 'waiting');
    const b = await sameTable(seats[4], 'waiting');
    expect(a.seats).toEqual(b.seats);
    expect(a.seats).toHaveLength(7);
    await openNight(db, gameId);
    await sameTable(seats[2], 'prompt_ready');
  });

  it("says which seat is this phone's own", async () => {
    await setUp();
    await startGame(db, gameId);
    expect(await phoneView(db, seats[5])).toMatchObject({ seatNumber: 6 });
  });

  it('is not sent in the lobby or once the game has ended', async () => {
    expect(await phoneView(db, seats[0])).not.toHaveProperty('table');
    await setUp();
    await startGame(db, gameId);
    await db.query(`update games set status = 'ended', ended_at = now(), winning_team = 'good' where id = $1`, [gameId]);
    expect(await phoneView(db, seats[0])).not.toHaveProperty('table');
  });
});
