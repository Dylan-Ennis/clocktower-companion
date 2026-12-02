import { createTestDb } from '@/server/testDb';
import { createGroup } from '@/server/groups';
import { createGame, joinGame, listSeats, type SeatRow } from '@/server/games';
import { saveSetup, startGame, resendRole } from '@/server/setup';
import { phoneView, revealNext } from '@/server/phone';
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
    expect(await phoneView(db, seats[0])).toEqual({ screen: 'reveal_ready', displayName: 'A', life: { dead: false, ghostVoteUsed: false } });
    await revealNext(db, seats[0]);
    expect(await phoneView(db, seats[0])).toEqual({ screen: 'waiting', displayName: 'A', life: { dead: false, ghostVoteUsed: false } });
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
