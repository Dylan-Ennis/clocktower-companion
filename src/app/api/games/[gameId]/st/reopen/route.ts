import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, oneOf, readJson, str } from '@/server/http';
import { promptKinds } from '@/server/nightLoad';
import { reopenPrompt } from '@/server/nightSt';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId, kind } = await readJson(req, v => {
      const o = obj(v);
      return { seatId: str(o, 'seatId', 64), kind: oneOf(o, 'kind', promptKinds) };
    });
    const r = await reopenPrompt(db, gameId, seatId, kind);
    await ring(r.ring);
    return json({ ok: true });
  });
}
