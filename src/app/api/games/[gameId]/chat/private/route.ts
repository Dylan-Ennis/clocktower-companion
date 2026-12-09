import { requireSeat } from '@/server/auth';
import { openConversation } from '@/server/chat';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { handle, json, obj, readJson } from '@/server/http';

/** Opens (or finds) a private chat with 1 or 2 other players, by seat number. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    const { seatNumbers } = await readJson(req, v => {
      const raw = obj(v).seatNumbers;
      if (!Array.isArray(raw) || raw.length > 2 || !raw.every(n => Number.isInteger(n))) throw new AppError('BAD_REQUEST', 'Pick 1 or 2 players');
      return { seatNumbers: raw as number[] };
    });
    const { rows } = await db.query<{ id: string }>(
      'select id from seats where game_id = $1 and seat_number = any($2::int[])', [gameId, seatNumbers]);
    if (rows.length !== seatNumbers.length) throw new AppError('BAD_REQUEST', 'That player is not in this game');
    return json(await openConversation(db, gameId, seat, rows.map(r => r.id)));
  });
}
