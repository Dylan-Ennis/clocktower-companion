import { createTestDb } from '@/server/testDb';
import { toDay1 } from '@/server/dayTestKit';
import { endGame } from '@/server/endGame';
import { timerAction } from '@/server/http';
import { openNight } from '@/server/night';
import type { StartedGame } from '@/server/nightTestKit';
import { stView } from '@/server/stView';
import { tableView } from '@/server/table';
import { setDayTimer } from '@/server/timer';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
beforeEach(async () => {
  db = await createTestDb();
  g = await toDay1(db);
});

const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message?: string }) => e);
/** Seconds until the timer ends (negative once it has), or null when there is none. */
const left = async () =>
  (await db.query<{ s: number | null }>('select extract(epoch from day_timer_ends_at - now())::float8 as s from games where id = $1', [g.gameId])).rows[0].s;
const about = (n: number) => [n - 1.5, n + 1.5] as const;
const between = (v: number | null, [lo, hi]: readonly [number, number]) => { expect(v).not.toBeNull(); expect(v!).toBeGreaterThan(lo); expect(v!).toBeLessThan(hi); };

describe('setDayTimer', () => {
  it('starts a timer that every screen can read', async () => {
    await setDayTimer(db, g.gameId, { action: 'start', minutes: 5 });
    between(await left(), about(300));
    const table = await tableView(db, g.gameId);
    expect(table.timer).not.toBeNull();
    expect(Date.parse(table.timer!.endsAt) - Date.parse(table.now)).toBeGreaterThan(298_000);
    const st = await stView(db, g.gameId);
    expect(st.game.timer).toEqual(table.timer);
    expect(Number.isNaN(Date.parse(st.game.now))).toBe(false);
  });

  it('adds and cuts a minute', async () => {
    await setDayTimer(db, g.gameId, { action: 'start', minutes: 5 });
    await setDayTimer(db, g.gameId, { action: 'add', seconds: 60 });
    between(await left(), about(360));
    await setDayTimer(db, g.gameId, { action: 'add', seconds: -60 });
    await setDayTimer(db, g.gameId, { action: 'add', seconds: -60 });
    between(await left(), about(240));
  });

  it('never moves the end earlier than now', async () => {
    await setDayTimer(db, g.gameId, { action: 'start', minutes: 1 });
    await setDayTimer(db, g.gameId, { action: 'add', seconds: -60 });
    await setDayTimer(db, g.gameId, { action: 'add', seconds: -60 });
    between(await left(), [-2, 0.5]);
  });

  it('ends now, and adding to a finished timer counts from now', async () => {
    await setDayTimer(db, g.gameId, { action: 'start', minutes: 5 });
    await setDayTimer(db, g.gameId, { action: 'end' });
    between(await left(), [-2, 0.5]);
    expect((await tableView(db, g.gameId)).timer).not.toBeNull();
    await db.query(`update games set day_timer_ends_at = now() - interval '10 minutes' where id = $1`, [g.gameId]);
    await setDayTimer(db, g.gameId, { action: 'add', seconds: 60 });
    between(await left(), about(60));
  });

  it('clears the timer, and then there is nothing to add to', async () => {
    await setDayTimer(db, g.gameId, { action: 'start', minutes: 5 });
    await setDayTimer(db, g.gameId, { action: 'clear' });
    expect(await left()).toBeNull();
    expect((await tableView(db, g.gameId)).timer).toBeNull();
    expect((await stView(db, g.gameId)).game.timer).toBeNull();
    expect(await errOf(setDayTimer(db, g.gameId, { action: 'add', seconds: 60 }))).toMatchObject({ code: 'INVALID_STATE', message: 'Start the timer first' });
  });

  it('refuses a length that is not 1 to 60 whole minutes', async () => {
    for (const minutes of [0, 61, 2.5, -1]) {
      expect(await errOf(setDayTimer(db, g.gameId, { action: 'start', minutes }))).toMatchObject({ code: 'BAD_REQUEST' });
    }
    expect(await left()).toBeNull();
  });

  it('only runs by day', async () => {
    await openNight(db, g.gameId);
    for (const input of [{ action: 'start', minutes: 5 }, { action: 'add', seconds: 60 }, { action: 'end' }, { action: 'clear' }] as const) {
      expect(await errOf(setDayTimer(db, g.gameId, input))).toMatchObject({ code: 'INVALID_STATE', message: 'It is not day' });
    }
  });

  it('is cleared by dusk', async () => {
    await setDayTimer(db, g.gameId, { action: 'start', minutes: 5 });
    await openNight(db, g.gameId);
    expect(await left()).toBeNull();
  });

  it('is cleared when the game ends', async () => {
    await setDayTimer(db, g.gameId, { action: 'start', minutes: 5 });
    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    expect(await left()).toBeNull();
  });

  it('rings every phone, the Storyteller and the table, and is logged', async () => {
    const r = await setDayTimer(db, g.gameId, { action: 'start', minutes: 5 });
    const { rows: [k] } = await db.query<{ st_channel_key: string; table_channel_key: string }>('select st_channel_key, table_channel_key from games where id = $1', [g.gameId]);
    expect([...r.ring].sort()).toEqual([...g.seats.map(s => s.channelKey), k.st_channel_key, k.table_channel_key].sort());
    const { rows } = await db.query<{ phase: string; payload: unknown }>(`select phase, payload from events where game_id = $1 and type = 'timer'`, [g.gameId]);
    expect(rows).toEqual([{ phase: 'D1', payload: { action: 'start', minutes: 5 } }]);
  });
});

describe('timerAction', () => {
  it('reads the four actions', () => {
    expect(timerAction({ action: 'start', minutes: 5 })).toEqual({ action: 'start', minutes: 5 });
    expect(timerAction({ action: 'add', seconds: 60 })).toEqual({ action: 'add', seconds: 60 });
    expect(timerAction({ action: 'add', seconds: -60 })).toEqual({ action: 'add', seconds: -60 });
    expect(timerAction({ action: 'end', extra: 1 })).toEqual({ action: 'end' });
    expect(timerAction({ action: 'clear' })).toEqual({ action: 'clear' });
  });
  it('refuses anything else', () => {
    for (const bad of [{ action: 'add', seconds: 30 }, { action: 'start' }, { action: 'start', minutes: '5' }, {}, { action: 'pause' }, null, 'start']) {
      expect(() => timerAction(bad)).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
    }
  });
});
