import { createTestDb } from '@/server/testDb';
import { openNight } from '@/server/night';
import { startedGame } from '@/server/nightTestKit';

describe('info schema', () => {
  it('accepts "nothing" cards and a Ravenkeeper preset', async () => {
    const db = await createTestDb();
    const g = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp']);
    await db.query(
      `insert into info_given (game_id, phase, player_id, info_type, info_text) values ($1, 'N1', $2, 'nothing', 'Nothing new for you tonight.')`,
      [g.gameId, g.seats[0].playerId]);
    await openNight(db, g.gameId);
    await db.query(`update night_prompts set preset = $2 where seat_id = $1`, [g.seats[0].id, JSON.stringify({ default: 'correct', bySeat: {} })]);
    const { rows } = await db.query<{ preset: unknown }>('select preset from night_prompts where seat_id = $1', [g.seats[0].id]);
    expect(rows[0].preset).toEqual({ default: 'correct', bySeat: {} });
  });
});
