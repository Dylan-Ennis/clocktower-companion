import { requireSeat } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, readJson, str } from '@/server/http';
import { AppError } from '@/server/errors';
import { setVoteHand } from '@/server/phoneVote';

/** The calling phone's own hand, for this nomination only. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    const { nominationId, raised } = await readJson(req, v => {
      const body = obj(v);
      if (typeof body.raised !== 'boolean') throw new AppError('BAD_REQUEST', 'Choose whether to raise or lower your hand');
      return { nominationId: str(body, 'nominationId', 64), raised: body.raised };
    });
    const r = await setVoteHand(db, seat, nominationId, raised);
    await ring(r.ring);
    return json({ ok: true });
  });
}
