import { randomInt } from 'node:crypto';
import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { drawBag } from '@/lib/rules/draw';
import { listSeats } from '@/server/games';
import { handle, json } from '@/server/http';
import { stView } from '@/server/stView';

/** "Draw from the bag": a suggested legal assignment. Nothing is saved until the ST saves setup. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { game } = await stView(db, gameId);
    const seats = await listSeats(db, gameId);
    const rng = () => randomInt(0, 2 ** 32) / 2 ** 32;
    const bag = drawBag(game.scriptId, game.playerCount, rng);
    return json({ assignments: seats.slice(0, bag.length).map((s, i) => ({ seatId: s.id, characterId: bag[i] })) });
  });
}
