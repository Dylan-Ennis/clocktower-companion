import type { Db } from '@/server/db';
import type { SeatRow } from '@/server/games';
import type { TableView } from '@/server/table';
import { travellerUsed } from '@/server/travellerAbilityState';

export type TravellerPhoneAction =
  | { kind: 'bureaucrat' | 'thief' | 'harlot' | 'bonecollector'; seatId: string; targets: { id: string; name: string }[] }
  | { kind: 'harlot_consent'; seatId: string }
  | { kind: 'beggar'; seatId: string; targetSeatId: string };

export async function travellerPhoneAction(db: Db, seat: SeatRow, table: TableView, dead: boolean, ghostVoteUsed: boolean): Promise<TravellerPhoneAction | undefined> {
  const { phase, playMode } = table;
  if (!phase || !table.seats.some(s => s.travellerRole)) return undefined;
  if (phase.startsWith('D')) {
    if (playMode !== 'online' || !dead || ghostVoteUsed) return undefined;
    const { rows: [beggar] } = await db.query<{ id: string }>(
      "select id from seats where game_id = $1 and traveller_type = 'beggar' and is_alive and traveller_departed_at is null", [seat.gameId]);
    return beggar ? { kind: 'beggar', seatId: beggar.id, targetSeatId: seat.id } : undefined;
  }
  const { rows: [request] } = await db.query<{ seat_id: string }>(
    "select a.seat_id from traveller_ability_actions a join seats s on s.id = a.seat_id\n"
      + "where a.game_id = $1 and a.phase = $2 and a.target_seat_id = $3 and a.ability = 'harlot'\n"
      + "  and a.detail->>'accepts' is null and s.is_alive and s.traveller_departed_at is null", [seat.gameId, phase, seat.id]);
  if (request) return { kind: 'harlot_consent', seatId: request.seat_id };
  if (dead) return undefined;
  const { rows: [own] } = await db.query<{ traveller_type: 'bureaucrat' | 'thief' | 'bonecollector' | 'harlot' | null }>(
    "select traveller_type from seats where id = $1 and traveller_type in ('bureaucrat', 'thief', 'bonecollector', 'harlot')\n"
      + "and exists (select 1 from night_prompts where seat_id = $1 and phase = $2)", [seat.id, phase]);
  const kind = own?.traveller_type;
  if (!kind || (phase === 'N1' && (kind === 'bonecollector' || kind === 'harlot'))) return undefined;
  if (await travellerUsed(db, seat.gameId, seat.id, kind, kind === 'bonecollector' ? undefined : phase)) return undefined;
  const { rows } = await db.query<{ id: string; seat_number: number }>("select id, seat_number from seats where game_id = $1 and traveller_departed_at is null", [seat.gameId]);
  const ids = new Map(rows.map(row => [row.seat_number, row.id]));
  const targets = table.seats.filter(s => kind === 'bonecollector' ? s.dead : kind === 'harlot' ? !s.dead : s.seatNumber !== seat.seatNumber)
    .flatMap(s => ids.has(s.seatNumber) ? [{ id: ids.get(s.seatNumber)!, name: s.name }] : []);
  return targets.length ? { kind, seatId: seat.id, targets } : undefined;
}
