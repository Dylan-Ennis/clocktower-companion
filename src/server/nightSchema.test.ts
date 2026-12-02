import { createTestDb } from '@/server/testDb';
import { createGroup } from '@/server/groups';
import { createGame, joinGame, listSeats } from '@/server/games';
import type { Db } from '@/server/db';

let db: Db;
let groupId: string;

beforeEach(async () => {
  db = await createTestDb();
  ({ groupId } = await createGroup(db, 'G'));
});

const newGame = () => createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: `ST${Math.random()}` }, isPractice: false });

const insertPrompt = (gameId: string, seatId: string, phase = 'N1', kind = 'dusk') =>
  db.query(
    `insert into night_prompts (game_id, phase, seat_id, kind, character_id, acting_character_id, alive_at_dusk, title, choose_count, allow_self, record_as)
     values ($1, $2, $3, $4, 'imp', 'imp', true, 'Pick', 1, false, 'suspicion')`,
    [gameId, phase, seatId, kind],
  );

describe('night schema', () => {
  it('gives every game its own long ST channel key', async () => {
    const a = await newGame();
    const b = await newGame();
    const { rows } = await db.query<{ st_channel_key: string }>('select st_channel_key from games where id = any($1) order by id', [[a.gameId, b.gameId]]);
    expect(rows).toHaveLength(2);
    expect(rows[0].st_channel_key.length).toBeGreaterThanOrEqual(36);
    expect(rows[0].st_channel_key).not.toBe(rows[1].st_channel_key);
  });

  it('allows one prompt per seat, phase and kind, and only in night phases', async () => {
    const g = await newGame();
    await joinGame(db, { roomCode: g.roomCode, player: { newName: 'A' } });
    const [seat] = await listSeats(db, g.gameId);
    await insertPrompt(g.gameId, seat.id);
    await expect(insertPrompt(g.gameId, seat.id)).rejects.toMatchObject({ code: '23505' });
    await insertPrompt(g.gameId, seat.id, 'N1', 'triggered');
    await expect(insertPrompt(g.gameId, seat.id, 'D1')).rejects.toThrow();
  });

  it('has row level security on', async () => {
    const { rows } = await db.query<{ relrowsecurity: boolean }>(`select relrowsecurity from pg_class where relname = 'night_prompts'`);
    expect(rows[0].relrowsecurity).toBe(true);
  });

  it('exposes each seat channel key on seat rows', async () => {
    const g = await newGame();
    await joinGame(db, { roomCode: g.roomCode, player: { newName: 'A' } });
    const [seat] = await listSeats(db, g.gameId);
    expect(seat.channelKey).toMatch(/.{20,}/);
  });
});
