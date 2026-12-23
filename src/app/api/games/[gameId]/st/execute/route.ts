import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, bool, obj, readJson, str } from '@/server/http';
import { execute } from '@/server/day';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { nominationId, scarletWomanTakesOver, survives, substituteSeatId } = await readJson(req, v => {
      const o = obj(v);
      return {
        nominationId: str(o, 'nominationId', 64),
        scarletWomanTakesOver: bool(o, 'scarletWomanTakesOver'),
        survives: o.survives === undefined ? undefined : bool(o, 'survives'),
        substituteSeatId: o.substituteSeatId === undefined ? undefined : str(o, 'substituteSeatId', 64),
      };
    });
    const r = await execute(db, gameId, nominationId, { scarletWomanTakesOver, survives, substituteSeatId });
    await ring(r.ring);
    return json({ ok: true });
  });
}
