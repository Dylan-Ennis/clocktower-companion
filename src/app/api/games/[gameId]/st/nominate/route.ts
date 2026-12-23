import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, readJson, str } from '@/server/http';
import { addNomination } from '@/server/day';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { nominatorSeatId, nomineeSeatId } = await readJson(req, v => {
      const o = obj(v);
      return { nominatorSeatId: o.nominatorSeatId === null ? null : str(o, 'nominatorSeatId', 64), nomineeSeatId: str(o, 'nomineeSeatId', 64) };
    });
    const r = await addNomination(db, gameId, nominatorSeatId, nomineeSeatId);
    await ring(r.ring);
    return json({ ok: true, nominationId: r.nominationId });
  });
}
