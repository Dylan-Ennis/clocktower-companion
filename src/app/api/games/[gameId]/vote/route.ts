import { requireSeat } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { bool, handle, json, obj, optStr, readJson } from '@/server/http';
import { castVote, openNominationId } from '@/server/phoneVote';
import { AppError } from '@/server/errors';

/** Online games: this player's vote on the vote going round, on their turn. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    const { yes, nominationId: requested } = await readJson(req, v => ({
      yes: bool(obj(v), 'yes'), nominationId: optStr(obj(v), 'nominationId', 64),
    }));
    const nominationId = requested ?? await openNominationId(db, gameId);
    if (!nominationId) throw new AppError('INVALID_STATE', 'No vote is going');
    const r = await castVote(db, seat, nominationId, yes);
    await ring(r.ring);
    return json({ ok: true });
  });
}
