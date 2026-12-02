import { createTestDb } from '@/server/testDb';
import { auditGame } from '@/server/audit';
import { toDay1 } from '@/server/dayTestKit';
import { addNomination, execute, setVotes } from '@/server/day';
import { endGame } from '@/server/endGame';
import { createPlayer } from '@/server/players';
import type { Db } from '@/server/db';

let db: Db;
beforeEach(async () => { db = await createTestDb(); });

describe('database hardening', () => {
  it('only accepts known event actors (M4)', async () => {
    const g = await toDay1(db);
    const insert = (actor: string) =>
      db.query(`insert into events (game_id, actor, type) values ($1, $2, 'x')`, [g.gameId, actor]);
    await insert('st');
    await insert('system');
    await insert(`seat:${g.seats[0].id}`);
    await expect(insert('bob')).rejects.toThrow();
    await expect(insert('seat:nope')).rejects.toThrow();
  });

  it('orders deaths within one transaction by when they happened (M27)', async () => {
    const g = await toDay1(db);
    await db.transaction(async tx => {
      for (const s of g.seats.slice(0, 3)) {
        await tx.query(`insert into deaths (game_id, phase, player_id, cause) values ($1, 'D1', $2, 'other')`, [g.gameId, s.playerId]);
      }
    });
    const { rows } = await db.query<{ player_id: string }>('select player_id from deaths order by created_at');
    expect(rows.map(r => r.player_id)).toEqual(g.seats.slice(0, 3).map(s => s.playerId));
  });

  it('times nominations by the moment they are made, not the transaction start (M28)', async () => {
    const { rows } = await db.query<{ d: string }>(
      `select column_default as d from information_schema.columns where table_name = 'nominations' and column_name = 'created_at'`);
    expect(rows[0].d).toMatch(/clock_timestamp/);
  });
});

describe('auditGame (M5)', () => {
  it('finds nothing wrong after a played game', async () => {
    const g = await toDay1(db);
    const { nominationId } = await addNomination(db, g.gameId, g.seatOf('chef').id, g.seatOf('imp').id);
    await setVotes(db, g.gameId, nominationId, { count: 6 });
    await execute(db, g.gameId, nominationId, { scarletWomanTakesOver: true });
    await endGame(db, g.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
    expect(await auditGame(db, g.gameId)).toEqual([]);
  });

  it('reports a player who is referenced but not seated', async () => {
    const g = await toDay1(db);
    const stranger = (await createPlayer(db, g.groupId, 'Stranger')).id;
    await db.query(`insert into suspicion_picks (game_id, phase, player_id, suspected_player_id) values ($1, 'N1', $2, $3)`,
      [g.gameId, g.seats[0].playerId, stranger]);
    expect(await auditGame(db, g.gameId)).toEqual([`suspicion_picks.suspected_player_id: ${stranger} is not seated in this game`]);
  });
});
