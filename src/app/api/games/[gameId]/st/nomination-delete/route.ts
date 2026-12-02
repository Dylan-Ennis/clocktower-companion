import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, readJson, str } from '@/server/http';
import { deleteNomination } from '@/server/day';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { nominationId } = await readJson(req, v => ({ nominationId: str(obj(v), 'nominationId', 64) }));
    const r = await deleteNomination(db, gameId, nominationId);
    await ring(r.ring);
    return json({ ok: true });
  });
}
