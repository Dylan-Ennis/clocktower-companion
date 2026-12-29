import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { bool, handle, json, obj, readJson, str } from '@/server/http';
import { undoGenericStep } from '@/server/steps';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId, ...which } = await readJson(req, v => {
      const o = obj(v);
      return { seatId: str(o, 'seatId', 64), repeat: bool(o, 'repeat'), afterSwap: bool(o, 'afterSwap') };
    });
    const r = await undoGenericStep(db, gameId, seatId, which);
    await ring(r.ring);
    return json({ ok: true });
  });
}
