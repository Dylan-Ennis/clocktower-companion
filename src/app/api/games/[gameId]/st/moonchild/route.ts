import { requireStoryteller } from '@/server/auth';
import { recordMoonchildPick } from '@/server/day';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, readJson, str } from '@/server/http';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId, targetSeatId } = await readJson(req, v => {
      const o = obj(v);
      return { seatId: str(o, 'seatId', 64), targetSeatId: o.targetSeatId === null ? null : str(o, 'targetSeatId', 64) };
    });
    await ring((await recordMoonchildPick(db, gameId, seatId, targetSeatId)).ring);
    return json({ ok: true });
  });
}
