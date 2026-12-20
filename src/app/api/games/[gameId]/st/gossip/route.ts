import { requireStoryteller } from '@/server/auth';
import { GOSSIP_RESULTS, recordGossip } from '@/server/day';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, oneOf, readJson, str } from '@/server/http';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId, result } = await readJson(req, v => {
      const o = obj(v);
      return { seatId: str(o, 'seatId', 64), result: o.result === null ? null : oneOf(o, 'result', GOSSIP_RESULTS) };
    });
    await ring((await recordGossip(db, gameId, seatId, result)).ring);
    return json({ ok: true });
  });
}
