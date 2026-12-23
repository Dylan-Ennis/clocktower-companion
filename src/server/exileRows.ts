import type { Db } from '@/server/db';

/** Reading exiles, and ending an open one early. Kept apart from `exile.ts` so the day, night and end-game files can use it. */

export type ExileOutcome = 'passed' | 'passed_survived' | 'failed' | 'cancelled';

export interface ExileView {
  id: string;
  travellerSeatId: string;
  calledBySeatId: string | null;
  supportCount: number;
  playerCount: number;
  needed: number;
  /** Null while the phones are still answering. */
  outcome: ExileOutcome | null;
  /** Who answered on their phone, in order, and who of them supports it. Online games only. */
  answeredSeatIds: string[];
  supportSeatIds: string[];
}

/** A phase's exiles, oldest first. A player who has left no longer counts in an open one. */
export async function exilesOn(db: Db, gameId: string, phase: string): Promise<ExileView[]> {
  const { rows } = await db.query<{
    id: string; traveller_seat: string; caller_seat: string | null; support_count: number; player_count: number; needed: number; outcome: ExileOutcome | null;
  }>(
    `select e.id, t.id as traveller_seat, c.id as caller_seat, e.support_count, e.player_count, e.needed, e.outcome
     from exiles e join seats t on t.game_id = e.game_id and t.player_id = e.traveller_id
     left join seats c on c.game_id = e.game_id and c.player_id = e.called_by_id
     where e.game_id = $1 and e.phase = $2 order by e.opened_at, e.id`, [gameId, phase]);
  if (rows.length === 0) return [];
  const { rows: answers } = await db.query<{ exile_id: string; seat_id: string; supported: boolean }>(
    `select x.exile_id, s.id as seat_id, x.supported
     from exile_supports x join exiles e on e.id = x.exile_id join seats s on s.game_id = e.game_id and s.player_id = x.player_id
     where e.game_id = $1 and e.phase = $2 and s.traveller_departed_at is null order by x.answered_at, s.seat_number`, [gameId, phase]);
  return rows.map(e => {
    const mine = answers.filter(a => a.exile_id === e.id);
    const supportSeatIds = mine.filter(a => a.supported).map(a => a.seat_id);
    return {
      id: e.id, travellerSeatId: e.traveller_seat, calledBySeatId: e.caller_seat,
      supportCount: e.outcome === null ? supportSeatIds.length : e.support_count,
      playerCount: e.player_count, needed: e.needed, outcome: e.outcome,
      answeredSeatIds: mine.map(a => a.seat_id), supportSeatIds,
    };
  });
}

/** Whether the phones are answering an exile right now. */
export async function exileIsOpen(db: Db, gameId: string): Promise<boolean> {
  const { rows } = await db.query('select 1 from exiles where game_id = $1 and outcome is null', [gameId]);
  return rows.length > 0;
}

/** Ends the open exile without a result: the game ended, or the Traveller (`travellerPlayerId`) left or died another way. */
export async function cancelOpenExile(tx: Db, gameId: string, travellerPlayerId: string | null = null): Promise<void> {
  await tx.query(
    `update exiles e set outcome = 'cancelled', closed_at = now(), support_count = (
       select count(*) from exile_supports x join seats s on s.game_id = e.game_id and s.player_id = x.player_id
       where x.exile_id = e.id and x.supported and s.traveller_departed_at is null)
     where e.game_id = $1 and e.outcome is null and ($2::uuid is null or e.traveller_id = $2)`, [gameId, travellerPlayerId]);
}
