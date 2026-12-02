import { requireSeat } from '@/server/auth';
import { getDb } from '@/server/db';
import { handle, json } from '@/server/http';
import { revealNext } from '@/server/phone';

/** Returns the next card for this phone exactly once; afterwards it is gone for good. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    return json({ card: await revealNext(db, seat) });
  });
}
