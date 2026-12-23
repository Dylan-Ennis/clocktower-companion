import { createTestDb } from '@/server/testDb';
import { addNomination, setLoggingLevel, setVotes } from '@/server/day';
import { DAY_GAME } from '@/server/dayTestKit';
import { endGame } from '@/server/endGame';
import { answerExile, callExile, closeExile } from '@/server/exile';
import { listSeats } from '@/server/games';
import { createGroup } from '@/server/groups';
import { mergePlayers, PLAYER_LIST_REFERENCES, PLAYER_REFERENCES } from '@/server/merge';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { createPlayer } from '@/server/players';
import { groupStats } from '@/server/stats';
import { addTraveller } from '@/server/travellers';
import type { Db } from '@/server/db';

let db: Db;
beforeEach(async () => { db = await createTestDb(); });

const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);
const choose = async (g: StartedGame, who: string, target: string) => {
  const p = (await openPrompt(db, g.seatOf(who)))!;
  await submitPrompt(db, g.seatOf(who), { promptId: p.promptId, targetSeatIds: [g.seatOf(target).id] });
};

describe('mergePlayers', () => {
  it('moves every reference to the kept player (Review Focus 2)', async () => {
    const g = await startedGame(db, DAY_GAME, { isPractice: false });
    const x = g.seatOf('poisoner').playerId;
    await openNight(db, g.gameId);
    await choose(g, 'poisoner', 'chef');         // X's night action
    await choose(g, 'chef', 'poisoner');         // X is suspected
    // X's Minion info was written at Start, on their role card.
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
    await setLoggingLevel(db, g.gameId, 'full');
    const { nominationId } = await addNomination(db, g.gameId, g.seatOf('poisoner').id, g.seatOf('imp').id);
    await setVotes(db, g.gameId, nominationId, { yesSeatIds: [g.seatOf('poisoner').id, g.seatOf('chef').id] });
    await addNomination(db, g.gameId, g.seatOf('chef').id, g.seatOf('poisoner').id);
    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null });

    const g2 = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp'], { groupId: g.groupId, isPractice: false, names: ['A', 'B', 'C', 'D', 'E'] });
    await endGame(db, g2.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
    await db.query('update games set storyteller_player_id = $2 where id = $1', [g2.gameId, x]);

    const y = (await createPlayer(db, g.groupId, 'Yolanda')).id;
    await mergePlayers(db, g.groupId, { fromPlayerId: x, keepPlayerId: y });

    for (const { table, column } of PLAYER_REFERENCES) {
      const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from ${table} where ${column} = $1`, [x]);
      expect({ table, column, n: rows[0].n }).toEqual({ table, column, n: 0 });
    }
    expect((await db.query('select 1 from players where id = $1', [x])).rows).toHaveLength(0);
    const { rows: events } = await db.query<{ game_id: string }>(`select game_id from events where type = 'player_merged' order by game_id`);
    expect(events.map(e => e.game_id).sort()).toEqual([g.gameId, g2.gameId].sort());
    const stats = await groupStats(db, g.groupId, { includePractice: false });
    expect(stats.byPlayer.find(p => p.playerId === y)).toMatchObject({ games: 1, gamesAsEvil: 1, gamesAsStoryteller: 1 });
  });

  it('moves an exile, its caller and its answers', async () => {
    const g = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp'], { isPractice: false, playMode: 'online' });
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    const nora = await addTraveller(db, g.gameId, { playerName: 'Nora', travellerType: 'thief', alignment: 'good' });
    const noraSeat = (await listSeats(db, g.gameId)).find(s => s.id === nora.seatId)!;
    // Nora calls their own exile and supports it, so they are in all three columns.
    await callExile(db, g.gameId, nora.seatId, { seatId: nora.seatId });
    await answerExile(db, noraSeat, true);
    await closeExile(db, g.gameId, false);
    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    const y = (await createPlayer(db, g.groupId, 'Yolanda')).id;
    await mergePlayers(db, g.groupId, { fromPlayerId: noraSeat.playerId, keepPlayerId: y });
    const { rows } = await db.query(
      'select e.traveller_id, e.called_by_id, x.player_id from exiles e join exile_supports x on x.exile_id = e.id where e.game_id = $1', [g.gameId]);
    expect(rows).toEqual([{ traveller_id: y, called_by_id: y, player_id: y }]);
  });

  it('knows every column that points at a player', async () => {
    const { rows } = await db.query<{ table: string; column: string }>(
      `select cl.relname as table, a.attname as column
       from pg_constraint c
       join pg_class cl on cl.oid = c.conrelid
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
       where c.contype = 'f' and c.confrelid = 'players'::regclass`);
    const key = (r: { table: string; column: string }) => `${r.table}.${r.column}`;
    expect(rows.map(key).sort()).toEqual(PLAYER_REFERENCES.map(key).sort());
  });

  it('knows every column that holds a list of player ids', async () => {
    const { rows } = await db.query<{ table: string; column: string }>(
      `select table_name as table, column_name as column from information_schema.columns
       where table_schema = 'public' and data_type = 'ARRAY' and udt_name = '_uuid'`);
    const key = (r: { table: string; column: string }) => `${r.table}.${r.column}`;
    // The other two lists hold seat ids, which a merge does not touch.
    const seatLists = ['night_prompts.not_seat_ids', 'nominations.voting_order'];
    expect(rows.map(key).filter(k => !seatLists.includes(k)).sort()).toEqual(PLAYER_LIST_REFERENCES.map(key).sort());
  });

  it('replaces the merged player inside a list of shown players, keeping the order', async () => {
    const g = await startedGame(db, DAY_GAME, { isPractice: false });
    const [a, b, c] = [g.seats[0].playerId, g.seats[1].playerId, g.seats[2].playerId];
    await db.query(
      `insert into info_given (game_id, phase, player_id, info_type, shown_player_ids, shown_character_ids)
       values ($1, 'N1', $2, 'players', $3::uuid[], null), ($1, 'N1', $2, 'demon_info', $4::uuid[], '{monk,mayor,soldier}'), ($1, 'N1', $2, 'players', $5::uuid[], null)`,
      [g.gameId, c, [a, b], [b, c], [c]]);
    const y = (await createPlayer(db, g.groupId, 'Yolanda')).id;
    // The merged player must have no seat in a running game: use a player who is only listed.
    const spare = (await createPlayer(db, g.groupId, 'Spare')).id;
    await db.query(`update info_given set shown_player_ids = array_append(shown_player_ids, $2::uuid) where game_id = $1 and shown_player_ids = $3::uuid[]`, [g.gameId, spare, [c]]);
    await mergePlayers(db, g.groupId, { fromPlayerId: spare, keepPlayerId: y });
    const { rows } = await db.query<{ shown_player_ids: string[] }>(`select shown_player_ids from info_given where game_id = $1 and shown_player_ids is not null order by shown_player_ids`, [g.gameId]);
    expect(rows.map(r => r.shown_player_ids).filter(l => l.includes(y))).toEqual([[c, y]]);
    expect(rows.flatMap(r => r.shown_player_ids)).not.toContain(spare);
    expect(rows).toHaveLength(3);
  });

  it('is not blocked by a game that never started (review)', async () => {
    const { createGame, joinGame } = await import('@/server/games');
    const { groupId } = await createGroup(db, 'G');
    const mike = (await createPlayer(db, groupId, 'Mike')).id;
    const mikeR = (await createPlayer(db, groupId, 'Mike R.')).id;
    const abandoned = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: 'ST' }, isPractice: false });
    await joinGame(db, { roomCode: abandoned.roomCode, player: { playerId: mike } });
    await mergePlayers(db, groupId, { fromPlayerId: mike, keepPlayerId: mikeR });
    const { rows } = await db.query<{ player_id: string }>('select player_id from seats where game_id = $1', [abandoned.gameId]);
    expect(rows).toEqual([{ player_id: mikeR }]);
  });

  describe('refuses (Review Focus 4)', () => {
    it('the same player, or one from another group', async () => {
      const { groupId } = await createGroup(db, 'G');
      const a = (await createPlayer(db, groupId, 'A')).id;
      const { groupId: other } = await createGroup(db, 'Other');
      const b = (await createPlayer(db, other, 'B')).id;
      expect((await errOf(mergePlayers(db, groupId, { fromPlayerId: a, keepPlayerId: a })))?.code).toBe('BAD_REQUEST');
      expect((await errOf(mergePlayers(db, groupId, { fromPlayerId: b, keepPlayerId: a })))?.code).toBe('BAD_REQUEST');
    });

    it('two players who sat in the same game, or anyone in a game still running', async () => {
      const g = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp'], { isPractice: false });
      const [p1, p2] = [g.seats[0].playerId, g.seats[1].playerId];
      const lone = (await createPlayer(db, g.groupId, 'Lone')).id;
      expect((await errOf(mergePlayers(db, g.groupId, { fromPlayerId: lone, keepPlayerId: p1 })))?.code).toBe('INVALID_STATE');
      await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
      expect((await errOf(mergePlayers(db, g.groupId, { fromPlayerId: p1, keepPlayerId: p2 })))?.code).toBe('INVALID_STATE');
      await mergePlayers(db, g.groupId, { fromPlayerId: lone, keepPlayerId: p1 });
    });
  });
});
