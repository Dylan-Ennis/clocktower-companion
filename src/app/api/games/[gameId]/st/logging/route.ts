import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, oneOf, readJson } from '@/server/http';
import { setLoggingLevel } from '@/server/day';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { level } = await readJson(req, v => ({ level: oneOf(obj(v), 'level', ['light', 'full'] as const) }));
    const r = await setLoggingLevel(db, gameId, level);
    await ring(r.ring);
    return json({ ok: true });
  });
}
