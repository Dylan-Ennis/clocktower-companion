import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, oneOf, optStr, readJson } from '@/server/http';
import { confirmKill, KILL_OUTCOMES } from '@/server/nightSt';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const input = await readJson(req, v => {
      const o = obj(v);
      return { outcome: oneOf(o, 'outcome', KILL_OUTCOMES), diedSeatId: optStr(o, 'diedSeatId', 64), newImpSeatId: optStr(o, 'newImpSeatId', 64) };
    });
    const r = await confirmKill(db, gameId, input);
    await ring(r.ring);
    return json({ ok: true });
  });
}
