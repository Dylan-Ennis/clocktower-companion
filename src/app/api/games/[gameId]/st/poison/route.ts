import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, nullableBool, obj, readJson, str } from '@/server/http';
import { setPoisonOverride } from '@/server/nightSt';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId, poisoned } = await readJson(req, v => {
      const o = obj(v);
      return { seatId: str(o, 'seatId', 64), poisoned: nullableBool(o, 'poisoned') };
    });
    const r = await setPoisonOverride(db, gameId, seatId, poisoned);
    await ring(r.ring);
    return json({ ok: true });
  });
}
