import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { bool, handle, json, obj, optStr, readJson, str } from '@/server/http';
import { markDeath } from '@/server/day';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId, ...opts } = await readJson(req, v => {
      const o = obj(v);
      return {
        seatId: str(o, 'seatId', 64), scarletWomanTakesOver: bool(o, 'scarletWomanTakesOver'), demonKill: bool(o, 'demonKill'),
        abilityOfSeatId: optStr(o, 'abilityOfSeatId', 64),
      };
    });
    const r = await markDeath(db, gameId, seatId, opts);
    await ring(r.ring);
    return json({ ok: true });
  });
}
