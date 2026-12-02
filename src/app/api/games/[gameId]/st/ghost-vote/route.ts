import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, bool, obj, readJson, str } from '@/server/http';
import { setGhostVote } from '@/server/day';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId, used } = await readJson(req, v => {
      const o = obj(v);
      return { seatId: str(o, 'seatId', 64), used: bool(o, 'used') };
    });
    const r = await setGhostVote(db, gameId, seatId, used);
    await ring(r.ring);
    return json({ ok: true });
  });
}
