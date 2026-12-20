import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, readJson, str } from '@/server/http';
import { undoGenericStep } from '@/server/steps';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId } = await readJson(req, v => ({ seatId: str(obj(v), 'seatId', 64) }));
    const r = await undoGenericStep(db, gameId, seatId);
    await ring(r.ring);
    return json({ ok: true });
  });
}
