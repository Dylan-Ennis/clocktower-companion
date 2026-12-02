import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, oneOf, readJson } from '@/server/http';
import { sendTeamInfo } from '@/server/nightInfo';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { step } = await readJson(req, v => ({ step: oneOf(obj(v), 'step', ['minion_info', 'demon_info'] as const) }));
    const r = await sendTeamInfo(db, gameId, step);
    await ring(r.ring);
    return json({ ok: true });
  });
}
