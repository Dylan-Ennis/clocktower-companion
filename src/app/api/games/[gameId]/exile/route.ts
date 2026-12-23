import { requireSeat } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { answerExile, callExile } from '@/server/exile';
import { bool, handle, int, json, obj, oneOf, readJson } from '@/server/http';

/** Online games: this player calls a Traveller's exile, or answers the one that is open. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    const input = await readJson(req, v => {
      const o = obj(v);
      return oneOf(o, 'action', ['call', 'answer'] as const) === 'call'
        ? { action: 'call' as const, travellerSeatNumber: int(o, 'travellerSeatNumber') }
        : { action: 'answer' as const, supported: bool(o, 'supported') };
    });
    if (input.action === 'answer') {
      const r = await answerExile(db, seat, input.supported);
      await ring(r.ring);
      return json({ ok: true });
    }
    const { rows: [traveller] } = await db.query<{ id: string }>(
      'select id from seats where game_id = $1 and seat_number = $2', [gameId, input.travellerSeatNumber]);
    const r = await callExile(db, gameId, traveller?.id ?? 'none', { seatId: seat.id });
    await ring(r.ring);
    return json({ ok: true });
  });
}
