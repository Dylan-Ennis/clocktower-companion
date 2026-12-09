import { requireSeat } from '@/server/auth';
import { messagesFor, MAX_MESSAGE, postMessage } from '@/server/chat';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, optStr, readJson, str } from '@/server/http';

/** Online games: the messages this player may read (the town square and their private chats). */
export async function GET(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    const after = new URL(req.url).searchParams.get('after') ?? undefined;
    return json(await messagesFor(db, gameId, { seat }, after));
  });
}

/** Posts to the town square (conversationId null) or one of this player's private chats. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    const input = await readJson(req, v => {
      const o = obj(v);
      return { conversationId: optStr(o, 'conversationId', 64), body: str(o, 'body', MAX_MESSAGE + 100) };
    });
    const r = await postMessage(db, gameId, { seat }, input);
    await ring(r.ring);
    return json({ ok: true });
  });
}
