import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, readJson, timerAction } from '@/server/http';
import { setDayTimer } from '@/server/timer';

/** The Storyteller starts, lengthens, shortens, ends or hides the day timer. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const input = await readJson(req, timerAction);
    const r = await setDayTimer(db, gameId, input);
    await ring(r.ring);
    return json({ ok: true });
  });
}
