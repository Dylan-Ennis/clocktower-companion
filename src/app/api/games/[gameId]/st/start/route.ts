import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { handle, json } from '@/server/http';
import { startGame } from '@/server/setup';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    await startGame(db, gameId);
    return json({ ok: true });
  });
}
