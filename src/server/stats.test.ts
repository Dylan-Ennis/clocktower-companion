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

describe('groupStats by script (Task 11)', () => {
  async function addSecondScriptGame(groupId: string) {
    await db.query(`insert into scripts (id, name, is_official, source_json) values ('other-script', 'Other Script', false, '{}')`);
    await db.query(
      `insert into games (group_id, room_code, st_code_hash, script_id, player_count, status, winning_team, is_practice)
       values ($1, 'OTHR', 'h', 'other-script', 5, 'ended', 'evil', false)`, [groupId]);
  }

  it('scriptId filters to that script, and null or missing means all', async () => {
    const done = await startedGame(db, FINISHED, { isPractice: false });
    await endGame(db, done.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    await addSecondScriptGame(done.groupId);

    const all = await groupStats(db, done.groupId, { includePractice: false });
    expect(all.totals.games).toBe(2);
    expect(all.scriptId).toBeNull();
    expect(all.availableScriptIds.sort()).toEqual(['other-script', 'trouble-brewing']);

    const tb = await groupStats(db, done.groupId, { includePractice: false, scriptId: 'trouble-brewing' });
    expect(tb.totals).toEqual({ games: 1, goodWins: 1, evilWins: 0 });
    expect(tb.scriptId).toBe('trouble-brewing');
    expect(tb.byScript.map(b => b.scriptId)).toEqual(['trouble-brewing']);
    expect(tb.availableScriptIds.sort()).toEqual(['other-script', 'trouble-brewing']);

    const other = await groupStats(db, done.groupId, { includePractice: false, scriptId: 'other-script' });
    expect(other.totals).toEqual({ games: 1, goodWins: 0, evilWins: 1 });
    expect((await groupStats(db, done.groupId, { includePractice: false, scriptId: null })).totals.games).toBe(2);
  });

  it('an old game (every new column null, no game_characters rows) is counted as before', async () => {
    const { groupId } = await createGroup(db, 'Old group');
    const ins = async (sql: string, p: unknown[]) => (await db.query<{ id: string }>(sql, p)).rows[0];
    const st = await ins(`insert into players (group_id, display_name, name_key) values ($1, 'ST', 'st') returning id`, [groupId]);
    const players: string[] = [];
    for (let i = 1; i <= 5; i++) players.push((await ins(`insert into players (group_id, display_name, name_key) values ($1, $2, $3) returning id`, [groupId, `O${i}`, `o${i}`])).id);
    const game = await ins(
      `insert into games (group_id, room_code, st_code_hash, script_id, player_count, storyteller_player_id, status, winning_team, win_reason, is_practice)
       values ($1, 'OLDG', 'h', 'trouble-brewing', 5, $2, 'ended', 'good', 'demon_executed', false) returning id`, [groupId, st.id]);
    const dealt = ['chef', 'empath', 'monk', 'poisoner', 'imp'];
    const alignments = ['good', 'good', 'good', 'evil', 'evil'];
    for (let i = 0; i < 5; i++) {
      await db.query(
        `insert into seats (game_id, player_id, seat_number, seat_token_hash, channel_key, starting_character_id, starting_alignment, final_character_id, final_alignment)
         values ($1, $2, $3, $4, $5, $6, $7, $6, $7)`,
        [game.id, players[i], i + 1, `th${i}`, `ck${i}`, dealt[i], alignments[i]]);
    }
    const { rows: pool } = await db.query('select 1 from game_characters where game_id = $1', [game.id]);
    expect(pool).toHaveLength(0);

    for (const scriptId of [undefined, null, 'trouble-brewing']) {
      const s = await groupStats(db, groupId, { includePractice: false, scriptId });
      expect(s.totals).toEqual({ games: 1, goodWins: 1, evilWins: 0 });
      expect(s.byPlayerCount).toEqual([{ playerCount: 5, games: 1, goodWins: 1, evilWins: 0 }]);
      expect(s.byCharacter.map(c => [c.characterId, c.games, c.wins]).sort()).toEqual([
        ['chef', 1, 1], ['empath', 1, 1], ['imp', 1, 0], ['monk', 1, 1], ['poisoner', 1, 0],
      ]);
      expect(s.byPlayer.find(p => p.playerId === st.id)?.gamesAsStoryteller).toBe(1);
    }
  });
});
