import type { Db } from '@/server/db';
import { normalizeCode } from '@/server/codes';
import { AppError } from '@/server/errors';
import { daySeats, executionDoneOn, nominationsOn } from '@/server/day';
import { appearsDeadSql } from '@/server/effects';
import { exilesOn } from '@/server/exileRows';
import { voteNow } from '@/server/phoneVote';
import { supportsHandSignals } from '@/server/phoneVoteState';
import { isUuid } from '@/server/sql';
import { activeTraveller } from '@/server/travellerAbilityState';

/**
 * The table: what everyone in the room may know, right now. It is shown on a shared screen and on
 * every phone. Traveller names are public, and every alignment and regular role stays private.
 */
export type TableSeat = {
  seatNumber: number; name: string; dead: boolean; ghostVoteUsed: boolean; travellerRole?: string; travellerAbility?: string;
};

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
  playMode: 'in_person' | 'online';
  /** The game's script, for the phones' character sheet (the whole script, never the bag). */
  scriptId: string;
  /** The Custom script's public roster. It contains no seat assignments. */
  customRoleIds?: string[];
  /** Online games: today's nominations and the vote going round, by seat number. Null in person. */
  online: OnlineTable | null;
};

export type OnlineTable = {
  /** A completed execution ends ordinary nominations for the day. */
  executionDone?: boolean;
  nominations: { nominatorSeatNumber: number | null; nomineeSeatNumber: number; voteCount: number | null; onTheBlock: boolean; additionalExecution?: boolean }[];
  vote: {
    nominationId: string;
    nomineeSeatNumber: number;
    nominatorSeatNumber: number | null;
    /** Everyone who votes, in turn: clockwise from the seat after the nominee, nominee last. */
    order: number[];
    /** Whose turn it is; null once every turn is over (the vote closes on the next look). */
    currentSeatNumber: number | null;
    turnEndsAt: string | null;
    settled: { seatNumber: number; yes: boolean }[];
    /** Only the weight of votes already cast is public, never a player's weight before they vote. */
    voteCount: number;
    /** Uncounted, reversible hands in voting order. Absent on scripts without this control. */
    raisedSeatNumbers?: number[];
  } | null;
  bishop?: boolean;
  butcherSeatNumber?: number;
  /** The exile the phones are answering. Support is public, like a raised hand. */
  exile: {
    travellerSeatNumber: number;
    /** Null when the Storyteller called it. */
    calledBySeatNumber: number | null;
    needed: number;
    playerCount: number;
    supportSeatNumbers: number[];
    answeredSeatNumbers: number[];
  } | null;
  /** Travellers whose exile was already called today. */
  exiledTodaySeatNumbers: number[];
};

/**
 * Whether the room knows this player as alive. By day, death is public at once. By night the room
 * goes by who was alive at dusk, so a death during the night never shows before dawn. A player who
 * only looks dead is dead for the room, with the same timing.
 */
export function publiclyAlive(phase: string | null, s: PublicLifeRow): boolean {
  return phase?.startsWith('N') ? (s.alive_at_dusk ?? s.is_alive) && !s.looked_dead_at_dusk : s.is_alive && !s.looks_dead;
}

/** What `publiclyAlive` goes by. `is_alive` is the truth: never send it, or which of these decided. */
export interface PublicLifeRow { is_alive: boolean; alive_at_dusk: boolean | null; looks_dead: boolean; looked_dead_at_dusk: boolean }

/**
 * The columns of a `seats` row `s` that make a `PublicLifeRow`. `$2` is the current phase (or '').
 * `alive_at_dusk` is null only until Dusk: someone who sat down during the night counts as alive.
 */
export const PUBLIC_LIFE_SQL = `s.is_alive, ${appearsDeadSql('s')} as looks_dead, ${appearsDeadSql('s', 'at_dusk')} as looked_dead_at_dusk,
            coalesce((select np.alive_at_dusk from night_prompts np where np.seat_id = s.id and np.phase = $2 and np.kind = 'dusk'),
              case when exists (select 1 from night_prompts np where np.game_id = s.game_id and np.phase = $2 and np.kind = 'dusk') then true end) as alive_at_dusk`;

const iso = (v: Date | string) => new Date(v).toISOString();

export async function tableView(db: Db, gameId: string, opts: { now?: Date } = {}): Promise<TableView> {
  if (!isUuid(gameId)) throw new AppError('NOT_FOUND', 'Game not found');
  const { rows: [g] } = await db.query<{
    room_code: string; status: TableView['status']; current_phase: string | null; winning_team: 'good' | 'evil' | null;
    day_timer_ends_at: Date | string | null; now: Date | string; play_mode: 'in_person' | 'online'; script_id: string;
    custom_role_ids: string[] | null;
  }>(
    `select room_code, status::text as status, current_phase, winning_team::text as winning_team, day_timer_ends_at, now() as now,
            play_mode::text as play_mode, script_id, custom_role_ids
     from games where id = $1`, [gameId]);
  if (!g) throw new AppError('NOT_FOUND', 'Game not found');

  const { rows } = await db.query<PublicLifeRow & {
    seat_number: number; display_name: string; ghost_vote_used: boolean; traveller_role: string | null; traveller_ability: string | null;
  }>(
    `select s.seat_number, p.display_name, s.ghost_vote_used, s.traveller_role, s.traveller_ability, ${PUBLIC_LIFE_SQL}
     from seats s join players p on p.id = s.player_id
     where s.game_id = $1 and s.traveller_departed_at is null order by s.seat_number`,
    [gameId, g.current_phase ?? '']);

  const byDay = g.status === 'in_progress' && !!g.current_phase?.startsWith('D');
  return {
    roomCode: g.room_code,
    status: g.status,
    phase: g.current_phase,
    seats: rows.map(r => {
      // Once the game is over nothing is hidden any more, even if it ended during a night.
      const alive = g.status === 'ended' ? r.is_alive : publiclyAlive(g.current_phase, r);
      // A ghost vote only exists for the dead, so a seat shown as alive never reports one: a vote
      // changed during the night can't give away tonight's death.
      return {
        seatNumber: r.seat_number, name: r.display_name, dead: !alive, ghostVoteUsed: !alive && r.ghost_vote_used,
        ...(r.traveller_role ? { travellerRole: r.traveller_role } : {}),
        ...(r.traveller_ability ? { travellerAbility: r.traveller_ability } : {}),
      };
    }),
    timer: byDay && g.day_timer_ends_at ? { endsAt: iso(g.day_timer_ends_at) } : null,
    now: iso(g.now),
    winningTeam: g.status === 'ended' ? g.winning_team : null,
    playMode: g.play_mode,
    scriptId: g.script_id,
    ...(g.custom_role_ids ? { customRoleIds: g.custom_role_ids } : {}),
    online: g.play_mode === 'online'
      ? await onlineTable(db, gameId, byDay ? g.current_phase! : null, opts.now ?? new Date(), supportsHandSignals(g.script_id, g.custom_role_ids))
      : null,
  };
}

async function onlineTable(db: Db, gameId: string, dayPhase: string | null, now: Date, showHands: boolean): Promise<OnlineTable> {
  if (!dayPhase) return { nominations: [], vote: null, exile: null, exiledTodaySeatNumbers: [] };
  const { rows: seats } = await db.query<{ player_id: string; id: string; seat_number: number; traveller_type: string | null }>(
    'select player_id, id, seat_number, traveller_type from seats where game_id = $1', [gameId]);
  const numberOfPlayer = new Map(seats.map(s => [s.player_id, s.seat_number]));
  const numberOfSeat = new Map(seats.map(s => [s.id, s.seat_number]));
  const noms = await nominationsOn(db, gameId, dayPhase);
  const open = await voteNow(db, gameId, dayPhase, now, showHands);
  const openNom = open && noms.find(n => n.id === open.nominationId);
  const exiles = await exilesOn(db, gameId, dayPhase);
  const exile = exiles.find(e => e.outcome === null);
  const number = (seatId: string) => numberOfSeat.get(seatId)!;
  const travellers = seats.some(s => s.traveller_type === 'bishop' || s.traveller_type === 'butcher')
    ? await daySeats(db, gameId, Number(dayPhase.slice(1))) : [];
  const bishop = !!activeTraveller(travellers, 'bishop');
  const butcher = activeTraveller(travellers, 'butcher');
  const executionDone = await executionDoneOn(db, gameId, dayPhase);
  const canNominateAgain = butcher && !noms.some(n => n.additional_execution) && executionDone;
  return {
    nominations: noms.map(n => ({
      nominatorSeatNumber: n.nominator_id ? numberOfPlayer.get(n.nominator_id) ?? null : null,
      nomineeSeatNumber: numberOfPlayer.get(n.nominee_id)!,
      // A count only once it is final: after the phones voted, or when the Storyteller entered one.
      voteCount: n.tallied_at || n.voting_closed_at || (!n.voting_started_at && n.vote_count !== 0) ? n.vote_count : null,
      // A vote stays in the log after an execution, but the candidate is no longer on the block.
      onTheBlock: n.on_the_block && !n.executed && n.additional_execution === executionDone,
      ...(n.additional_execution ? { additionalExecution: true } : {}),
    })),
    vote: open && openNom
      ? {
          nominationId: open.nominationId,
          nomineeSeatNumber: numberOfPlayer.get(openNom.nominee_id)!,
          nominatorSeatNumber: openNom.nominator_id ? numberOfPlayer.get(openNom.nominator_id) ?? null : null,
          order: (openNom.voting_order ?? []).map(id => numberOfSeat.get(id)!),
          currentSeatNumber: open.clock.currentSeatId ? numberOfSeat.get(open.clock.currentSeatId)! : null,
          turnEndsAt: open.clock.turnEndsAt === null ? null : new Date(open.clock.turnEndsAt).toISOString(),
          settled: open.clock.settled.map(v => ({ seatNumber: numberOfSeat.get(v.seatId)!, yes: v.yes })),
          voteCount: open.voteCount,
          ...(open.raisedSeatIds ? { raisedSeatNumbers: open.raisedSeatIds.map(number) } : {}),
        }
      : null,
    exile: exile
      ? {
          travellerSeatNumber: number(exile.travellerSeatId),
          calledBySeatNumber: exile.calledBySeatId ? number(exile.calledBySeatId) : null,
          needed: exile.needed, playerCount: exile.playerCount,
          supportSeatNumbers: exile.supportSeatIds.map(number), answeredSeatNumbers: exile.answeredSeatIds.map(number),
        }
      : null,
    exiledTodaySeatNumbers: exiles.filter(e => e.outcome !== 'cancelled').map(e => number(e.travellerSeatId)),
    ...(bishop ? { bishop: true } : {}),
    ...(executionDone ? { executionDone: true } : {}),
    ...(canNominateAgain ? { butcherSeatNumber: butcher.seatNumber } : {}),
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
