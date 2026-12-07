import type { Db } from '@/server/db';
import { normalizeCode } from '@/server/codes';
import { AppError } from '@/server/errors';
import { isUuid } from '@/server/sql';

/**
 * The table: what everyone in the room may know, right now. It is shown on a shared screen and on
 * every phone, so it never carries a character, a team, an id or a channel name.
 */
export type TableSeat = { seatNumber: number; name: string; dead: boolean; ghostVoteUsed: boolean };

export type TableView = {
  roomCode: string;
  status: 'lobby' | 'setup' | 'in_progress' | 'ended';
  /** "N1", "D3"; null before the game starts. */
  phase: string | null;
  /** In seat order. Before the game starts: whoever has joined so far. */
  seats: TableSeat[];
  /** The day timer's end, by day only. */
  timer: { endsAt: string } | null;
  /** The server's clock, so a screen can count down even if its own clock is wrong. */
  now: string;
  winningTeam: 'good' | 'evil' | null;
};

/**
 * Whether the room knows this player as alive. By day, death is public at once. By night the room
 * goes by who was alive at dusk, so a death during the night never shows before dawn.
 */
export function publiclyAlive(phase: string | null, isAlive: boolean, aliveAtDusk: boolean | null): boolean {
  return phase?.startsWith('N') ? (aliveAtDusk ?? true) : isAlive;
}

const iso = (v: Date | string) => new Date(v).toISOString();

export async function tableView(db: Db, gameId: string): Promise<TableView> {
  if (!isUuid(gameId)) throw new AppError('NOT_FOUND', 'Game not found');
  const { rows: [g] } = await db.query<{
    room_code: string; status: TableView['status']; current_phase: string | null; winning_team: 'good' | 'evil' | null;
    day_timer_ends_at: Date | string | null; now: Date | string;
  }>(
    `select room_code, status::text as status, current_phase, winning_team::text as winning_team, day_timer_ends_at, now() as now
     from games where id = $1`, [gameId]);
  if (!g) throw new AppError('NOT_FOUND', 'Game not found');

  const { rows } = await db.query<{
    seat_number: number; display_name: string; is_alive: boolean; ghost_vote_used: boolean; alive_at_dusk: boolean | null;
  }>(
    `select s.seat_number, p.display_name, s.is_alive, s.ghost_vote_used,
            (select np.alive_at_dusk from night_prompts np where np.seat_id = s.id and np.phase = $2 and np.kind = 'dusk') as alive_at_dusk
     from seats s join players p on p.id = s.player_id
     where s.game_id = $1 order by s.seat_number`,
    [gameId, g.current_phase ?? '']);

  const byDay = g.status === 'in_progress' && !!g.current_phase?.startsWith('D');
  return {
    roomCode: g.room_code,
    status: g.status,
    phase: g.current_phase,
    seats: rows.map(r => {
      // Once the game is over nothing is hidden any more, even if it ended during a night.
      const alive = g.status === 'ended' ? r.is_alive : publiclyAlive(g.current_phase, r.is_alive, r.alive_at_dusk);
      // A ghost vote only exists for the dead, so a seat shown as alive never reports one: a vote
      // changed during the night can't give away tonight's death.
      return { seatNumber: r.seat_number, name: r.display_name, dead: !alive, ghostVoteUsed: !alive && r.ghost_vote_used };
    }),
    timer: byDay && g.day_timer_ends_at ? { endsAt: iso(g.day_timer_ends_at) } : null,
    now: iso(g.now),
    winningTeam: g.status === 'ended' ? g.winning_team : null,
  };
}

/**
 * The table for a room code, with the table's doorbell channel. The newest game with that code:
 * a finished game keeps showing its result until the Storyteller makes the next one.
 */
export async function tableByRoomCode(db: Db, roomCode: string): Promise<(TableView & { channelKey: string }) | null> {
  const { rows: [g] } = await db.query<{ id: string; table_channel_key: string }>(
    'select id, table_channel_key from games where room_code = $1 order by created_at desc, id desc limit 1', [normalizeCode(roomCode)]);
  if (!g) return null;
  return { ...(await tableView(db, g.id)), channelKey: g.table_channel_key };
}
