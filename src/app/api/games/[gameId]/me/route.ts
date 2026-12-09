import { requireSeat } from '@/server/auth';
import { getDb } from '@/server/db';
import { handle, json } from '@/server/http';
import { phoneView } from '@/server/phone';
import { ring } from '@/server/doorbell';
import { settleDueVote } from '@/server/phoneVote';

/** What this phone should show right now, plus its own doorbell channel. Never includes role or info content. */
export async function GET(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    // A phone vote whose last turn has ended closes on the next look.
    await ring((await settleDueVote(db, gameId)).ring);
    return json({ ...(await phoneView(db, seat)), channelKey: seat.channelKey });
  });
}
