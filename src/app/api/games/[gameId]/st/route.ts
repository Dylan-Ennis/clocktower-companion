import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { handle, json } from '@/server/http';
import { stView } from '@/server/stView';

/** The Storyteller's grimoire view of the game. */
export async function GET(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    return json(await stView(db, gameId));
  });
}
