import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, bool, obj, readJson, str } from '@/server/http';
import { recordVirgin } from '@/server/day';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { nominationId, triggered } = await readJson(req, v => {
      const o = obj(v);
      return { nominationId: str(o, 'nominationId', 64), triggered: bool(o, 'triggered') };
    });
    const r = await recordVirgin(db, gameId, nominationId, triggered);
    await ring(r.ring);
    return json({ ok: true });
  });
}
