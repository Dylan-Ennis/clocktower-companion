import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, infoDraft, json, obj, readJson, str } from '@/server/http';
import { sendInfo } from '@/server/nightInfo';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId, draft, countsAsTrue, repeat } = await readJson(req, v => {
      const o = obj(v);
      return { seatId: str(o, 'seatId', 64), draft: infoDraft(o.draft), countsAsTrue: o.countsAsTrue === true, repeat: o.repeat === true };
    });
    const r = await sendInfo(db, gameId, seatId, { draft, countsAsTrue, repeat });
    await ring(r.ring);
    return json({ ok: true });
  });
}
