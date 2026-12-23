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
    const { seatId, repeat } = await readJson(req, v => ({ seatId: str(obj(v), 'seatId', 64), repeat: bool(obj(v), 'repeat') }));
    const r = await undoGenericStep(db, gameId, seatId, repeat);
    await ring(r.ring);
    return json({ ok: true });
  });
}
