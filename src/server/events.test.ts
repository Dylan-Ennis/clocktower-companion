import { createTestDb } from '@/server/testDb';
import { logEvent } from '@/server/events';

describe('logEvent', () => {
  it('appends a row with actor, type and payload', async () => {
    const db = await createTestDb();
    const { rows: [g] } = await db.query<{ id: string }>(
      `insert into groups (name, group_code, admin_code_hash) values ('g','CCCCCC','h') returning id`);
    const { rows: [game] } = await db.query<{ id: string }>(
      `insert into games (group_id, room_code, st_code_hash, script_id, player_count) values ($1,'ABCD','h','trouble-brewing',5) returning id`, [g.id]);
    await logEvent(db, { gameId: game.id, phase: null, actor: 'st', type: 'game_created', payload: { a: 1 } });
    const { rows } = await db.query<{ actor: string; type: string; payload: unknown }>('select actor, type, payload from events');
    expect(rows).toEqual([{ actor: 'st', type: 'game_created', payload: { a: 1 } }]);
  });
});
