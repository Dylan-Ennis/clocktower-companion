import { randomInt } from 'node:crypto';
import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { charactersForScript } from '@/lib/characters';
import { drawBag, drawShownCharacter } from '@/lib/rules/draw';
import { poolShortfall } from '@/lib/rules/pool';
import { AppError } from '@/server/errors';
import { listSeats } from '@/server/games';
import { handle, json, obj, strArray } from '@/server/http';
import { stView } from '@/server/stView';

/** The characters the ST ticked, if the request names any. No body at all means the whole script. */
async function chosenPool(req: Request): Promise<string[] | undefined> {
  const text = await req.text();
  if (!text.trim()) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new AppError('BAD_REQUEST', 'Expected a JSON body');
  }
  const o = obj(value);
  return o.pool === undefined || o.pool === null ? undefined : strArray(o, 'pool', 100);
}

/**
 * "Draw from the bag": a suggested legal assignment, from only the ticked characters when the
 * request has a `pool`. Nothing is saved until the ST saves setup.
 */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const pool = await chosenPool(req);
    const { game } = await stView(db, gameId);
    const seats = await listSeats(db, gameId);
    const rng = () => randomInt(0, 2 ** 32) / 2 ** 32;
    if (pool) {
      const short = poolShortfall(charactersForScript(game.scriptId), game.playerCount, pool);
      if (short.length > 0) throw new AppError('BAD_REQUEST', 'The ticked characters cannot fill this game.', short);
    }
    const bag = drawBag(game.scriptId, game.playerCount, rng, pool);
    return json({
      characterIds: bag,
      assignments: seats.slice(0, bag.length).map((s, i) => ({ seatId: s.id, characterId: bag[i] })),
      drunkShownCharacterId: drawShownCharacter(game.scriptId, bag, rng),
    });
  });
}
