import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json } from '@/server/http';
import { dawn } from '@/server/night';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const r = await dawn(db, gameId, { requireRead: true });
    await ring(r.ring);
    return json({ ok: true });
  });
}
