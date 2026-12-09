import { createTestDb } from '@/server/testDb';
import { createGroup } from '@/server/groups';
import { createGame } from '@/server/games';
import { setLoggingLevel } from '@/server/day';
import type { Db } from '@/server/db';

let db: Db;
let groupId: string;
beforeEach(async () => {
  db = await createTestDb();
  groupId = (await createGroup(db, 'G')).groupId;
});

const mode = async (gameId: string) =>
  (await db.query<{ play_mode: string; logging_level: string }>('select play_mode::text as play_mode, logging_level::text as logging_level from games where id = $1', [gameId])).rows[0];
const make = (playMode?: 'in_person' | 'online', extra: { previousGameId?: string; name?: string } = {}) =>
  createGame(db, {
    groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: extra.name ?? 'Story Teller' }, isPractice: false,
    ...(playMode ? { playMode } : {}), ...(extra.previousGameId ? { previousGameId: extra.previousGameId } : {}),
  });

describe('play mode', () => {
  it('is in person, with vote counts only, unless asked', async () => {
    expect(await mode((await make()).gameId)).toEqual({ play_mode: 'in_person', logging_level: 'light' });
  });

  it('an online game records every vote', async () => {
    expect(await mode((await make('online')).gameId)).toEqual({ play_mode: 'online', logging_level: 'full' });
  });

  it('an online game cannot go back to vote counts only', async () => {
    const g = await make('online');
    await expect(setLoggingLevel(db, g.gameId, 'light')).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect((await mode(g.gameId)).logging_level).toBe('full');
  });

  it('"New game" after an online game is online too', async () => {
    const first = await make('online');
    await db.query(`update games set status = 'ended' where id = $1`, [first.gameId]);
    const next = await make(undefined, { previousGameId: first.gameId, name: 'Second ST' });
    expect(await mode(next.gameId)).toEqual({ play_mode: 'online', logging_level: 'full' });
  });
});
