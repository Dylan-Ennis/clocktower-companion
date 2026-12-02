import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, bool, obj, readJson, str } from '@/server/http';
import { recordSlayerShot } from '@/server/day';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const input = await readJson(req, v => {
      const o = obj(v);
      return {
        shooterSeatId: str(o, 'shooterSeatId', 64), targetSeatId: str(o, 'targetSeatId', 64),
        hit: bool(o, 'hit'), scarletWomanTakesOver: bool(o, 'scarletWomanTakesOver'),
      };
    });
    const r = await recordSlayerShot(db, gameId, input);
    await ring(r.ring);
    return json({ ok: true });
  });
}
