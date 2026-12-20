import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { handle, infoDraft, json, obj } from '@/server/http';
import { startGame } from '@/server/setup';

/** Starting without a body leaves the suggestion for each seat in place. */
async function startOptions(req: Request): Promise<Parameters<typeof startGame>[2]> {
  const text = await req.text();
  if (!text.trim()) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new AppError('BAD_REQUEST', 'Expected a JSON body');
  }
  const { fakeDemonInfo } = obj(body);
  if (fakeDemonInfo === undefined || fakeDemonInfo === null) return undefined;
  return { fakeDemonInfo: Object.fromEntries(Object.entries(obj(fakeDemonInfo)).map(([seatId, draft]) => [seatId, infoDraft(draft)])) };
}

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    await startGame(db, gameId, await startOptions(req));
    return json({ ok: true });
  });
}
