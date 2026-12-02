import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { handle, json, obj, readJson, str } from '@/server/http';
import { resendRole } from '@/server/setup';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId } = await readJson(req, v => ({ seatId: str(obj(v), 'seatId', 64) }));
    await resendRole(db, gameId, seatId);
    return json({ ok: true });
  });
}
