import { createTestDb } from '@/server/testDb';
import { createGroup } from '@/server/groups';
import { createPlayer } from '@/server/players';
import {
  createGame, gameByRoomCode, joinGame, seatFromToken, isStorytellerOf, reorderSeats, releaseSeat, listSeats,
} from '@/server/games';
import type { Db } from '@/server/db';

let db: Db;
let groupId: string;
beforeEach(async () => {
  db = await createTestDb();
  groupId = (await createGroup(db, 'G')).groupId;
});

const errCode = async (p: Promise<unknown>) => p.then(() => 'no error', (e: { code?: string }) => e.code);
const newGame = (playerCount = 5) =>
  createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount, storyteller: { newName: 'Story Teller' }, isPractice: false });

describe('createGame', () => {
  it('creates a lobby game with a room code and a hashed ST code', async () => {
    const g = await newGame();
    expect(g.roomCode).toMatch(/^[A-Z]{4}$/);
    expect(await gameByRoomCode(db, g.roomCode.toLowerCase())).toMatchObject({ id: g.gameId, status: 'lobby', playerCount: 5 });
    const { rows: [row] } = await db.query<{ st_code_hash: string }>('select st_code_hash from games');
    expect(row.st_code_hash).not.toBe(g.stCode);
    expect(await isStorytellerOf(db, g.gameId, g.stCode)).toBe(true);
    expect(await isStorytellerOf(db, g.gameId, 'nope')).toBe(false);
    expect(await isStorytellerOf(db, g.gameId, undefined)).toBe(false);
  });
  it('logs an event', async () => {
    await newGame();
    expect((await db.query<{ type: string }>('select type from events')).rows.map(r => r.type)).toContain('game_created');
  });
});

describe('joinGame', () => {
  it('seats new players in join order', async () => {
    const g = await newGame();
    const a = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Anna' } });
    const b = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Ben' } });
    expect((await listSeats(db, g.gameId)).map(s => [s.displayName, s.seatNumber])).toEqual([['Anna', 1], ['Ben', 2]]);
    expect(a.player.displayName).toBe('Anna');
    expect(b.seatToken).not.toBe(a.seatToken);
  });
  it('an existing player can join by id', async () => {
    const g = await newGame();
    const p = await createPlayer(db, groupId, 'Anna');
    await expect(joinGame(db, { roomCode: g.roomCode, player: { playerId: p.id } })).resolves.toMatchObject({ player: p });
  });
  it('a new name that already exists is NAME_TAKEN', async () => {
    const g = await newGame();
    await createPlayer(db, groupId, 'Anna');
    expect(await errCode(joinGame(db, { roomCode: g.roomCode, player: { newName: 'ANNA' } }))).toBe('NAME_TAKEN');
  });
  it('unknown room code is NOT_FOUND', async () => {
    expect(await errCode(joinGame(db, { roomCode: 'QQQQ', player: { newName: 'Anna' } }))).toBe('NOT_FOUND');
  });
  it('a full game is GAME_FULL', async () => {
    const g = await newGame(5);
    for (const n of ['A', 'B', 'C', 'D', 'E']) await joinGame(db, { roomCode: g.roomCode, player: { newName: n } });
    expect(await errCode(joinGame(db, { roomCode: g.roomCode, player: { newName: 'F' } }))).toBe('GAME_FULL');
  });
  it('a game that left the lobby is GAME_NOT_IN_LOBBY', async () => {
    const g = await newGame();
    await db.query(`update games set status = 'setup'`);
    expect(await errCode(joinGame(db, { roomCode: g.roomCode, player: { newName: 'Anna' } }))).toBe('GAME_NOT_IN_LOBBY');
  });
  it('a second phone for a seated player is ALREADY_SEATED', async () => {
    const g = await newGame();
    const a = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Anna' } });
    expect(await errCode(joinGame(db, { roomCode: g.roomCode, player: { playerId: a.player.id } }))).toBe('ALREADY_SEATED');
  });
  it('a released seat can be reclaimed, and the old token stops working', async () => {
    const g = await newGame();
    const a = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Anna' } });
    await releaseSeat(db, g.gameId, a.seatId);
    expect(await seatFromToken(db, g.gameId, a.seatToken)).toBeNull();
    await db.query(`update games set status = 'in_progress'`);
    const again = await joinGame(db, { roomCode: g.roomCode, player: { playerId: a.player.id } });
    expect(again.seatId).toBe(a.seatId);
    expect(await seatFromToken(db, g.gameId, again.seatToken)).toMatchObject({ id: a.seatId, seatNumber: 1 });
    expect(await seatFromToken(db, g.gameId, a.seatToken)).toBeNull();
  });
});

describe('seats', () => {
  it('seatFromToken rejects wrong or missing tokens', async () => {
    const g = await newGame();
    const a = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Anna' } });
    expect(await seatFromToken(db, g.gameId, a.seatToken)).toMatchObject({ id: a.seatId, displayName: 'Anna' });
    expect(await seatFromToken(db, g.gameId, 'wrong')).toBeNull();
    expect(await seatFromToken(db, g.gameId, undefined)).toBeNull();
  });
  it('reorderSeats swaps seat numbers', async () => {
    const g = await newGame();
    const a = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Anna' } });
    const b = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Ben' } });
    await reorderSeats(db, g.gameId, [b.seatId, a.seatId]);
    expect((await listSeats(db, g.gameId)).map(s => s.displayName)).toEqual(['Ben', 'Anna']);
  });
  it('reorderSeats must include every seat', async () => {
    const g = await newGame();
    const a = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Anna' } });
    await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Ben' } });
    expect(await errCode(reorderSeats(db, g.gameId, [a.seatId]))).toBe('BAD_REQUEST');
  });
});

describe('resuming a seat from this phone', () => {
  it('a phone that still holds its seat cookie gets its seat back instead of ALREADY_SEATED', async () => {
    const g = await newGame();
    const a = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Anna' } });
    await db.query(`update games set status = 'in_progress'`);
    const again = await joinGame(db, { roomCode: g.roomCode, player: { playerId: a.player.id }, existingSeatToken: a.seatToken });
    expect(again).toMatchObject({ seatId: a.seatId, seatToken: a.seatToken, resumed: true });
  });
  it('a token for a different seat does not let you take someone else', async () => {
    const g = await newGame();
    const a = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Anna' } });
    const b = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Ben' } });
    expect(await errCode(joinGame(db, { roomCode: g.roomCode, player: { playerId: b.player.id }, existingSeatToken: a.seatToken }))).toBe('ALREADY_SEATED');
  });
});
