import { createTestDb } from '@/server/testDb';
import { endGame } from '@/server/endGame';
import { createGroup } from '@/server/groups';
import { startedGame } from '@/server/nightTestKit';
import { groupStats } from '@/server/stats';
import type { Db } from '@/server/db';

let db: Db;
beforeEach(async () => { db = await createTestDb(); });

const FINISHED = ['chef', 'empath', 'monk', 'poisoner', 'imp'];
const RUNNING = ['washerwoman', 'librarian', 'soldier', 'spy', 'imp'];

describe('groupStats (Review Focus 1)', () => {
  it('counts only ended games, never one still running', async () => {
    const done = await startedGame(db, FINISHED, { isPractice: false });
    await endGame(db, done.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
    await startedGame(db, RUNNING, { groupId: done.groupId, isPractice: false });

    const s = await groupStats(db, done.groupId, { includePractice: false });
    expect(s.totals).toEqual({ games: 1, goodWins: 0, evilWins: 1 });
    expect(s.byCharacter.map(c => c.characterId).sort()).toEqual([...FINISHED].sort());
    expect(JSON.stringify(s)).not.toMatch(/washerwoman|librarian|"spy"/);
    expect(s.group.name).toBe('Night group');
    expect(s.players[done.seats[0].playerId]).toBe('P1');
    expect(s.characters.imp).toEqual({ name: 'Imp', team: 'demon' });
    expect(s.scripts['trouble-brewing']).toBe('Trouble Brewing');
    const p1 = s.byPlayer.find(p => p.playerId === done.seats[0].playerId)!;
    expect(p1).toMatchObject({ games: 1, gamesAsGood: 1, winsAsGood: 0 });
  });

  it('leaves practice games out unless asked', async () => {
    const practice = await startedGame(db, FINISHED);
    await endGame(db, practice.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    expect((await groupStats(db, practice.groupId, { includePractice: false })).totals.games).toBe(0);
    expect((await groupStats(db, practice.groupId, { includePractice: true })).totals).toEqual({ games: 1, goodWins: 1, evilWins: 0 });
  });

  it('is all zeros for a group with no finished games (Review Focus 5)', async () => {
    const { groupId } = await createGroup(db, 'Quiet group');
    const s = await groupStats(db, groupId, { includePractice: true });
    expect(s).toMatchObject({ totals: { games: 0, goodWins: 0, evilWins: 0 }, byPlayerCount: [], byCharacter: [], byPlayer: [], includePractice: true });
  });
});
