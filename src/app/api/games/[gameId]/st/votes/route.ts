import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, readJson, str, votesInput } from '@/server/http';
import { setVotes } from '@/server/day';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { nominationId, votes } = await readJson(req, v => ({ nominationId: str(obj(v), 'nominationId', 64), votes: votesInput(v) }));
    const r = await setVotes(db, gameId, nominationId, votes);
    await ring(r.ring);
    return json({ ok: true });
  });
}
