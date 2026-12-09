import { requireSeat } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, readJson } from '@/server/http';
import { nominateFromPhone } from '@/server/phoneVote';

/** Online games: this player nominates someone. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    const { nomineeSeatNumber } = await readJson(req, v => ({ nomineeSeatNumber: Number(obj(v).nomineeSeatNumber) }));
    const { rows: [nominee] } = Number.isInteger(nomineeSeatNumber)
      ? await db.query<{ id: string }>('select id from seats where game_id = $1 and seat_number = $2', [gameId, nomineeSeatNumber])
      : { rows: [] as { id: string }[] };
    const r = await nominateFromPhone(db, seat, nominee?.id ?? 'none');
    await ring(r.ring);
    return json({ ok: true });
  });
}
