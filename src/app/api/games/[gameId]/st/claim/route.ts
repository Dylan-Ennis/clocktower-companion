import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { isStorytellerOf } from '@/server/games';
import { cookieNames, handle, json, obj, readJson, setAuthCookie, str } from '@/server/http';

/** Open the grimoire on another device with the game's secret Storyteller code. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const { stCode } = await readJson(req, v => ({ stCode: str(obj(v), 'stCode', 100).trim() }));
    if (!(await isStorytellerOf(await getDb(), gameId, stCode))) {
      throw new AppError('FORBIDDEN', 'That Storyteller link is not valid');
    }
    return setAuthCookie(json({ ok: true }), cookieNames.st(gameId), stCode);
  });
}
