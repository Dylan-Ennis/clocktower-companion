import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, readJson, str } from '@/server/http';
import { undoDeath } from '@/server/day';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { deathId } = await readJson(req, v => ({ deathId: str(obj(v), 'deathId', 64) }));
    const r = await undoDeath(db, gameId, deathId);
    await ring(r.ring);
    return json({ ok: true });
  });
}
