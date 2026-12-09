import { requireStoryteller } from '@/server/auth';
import { messagesFor, MAX_MESSAGE, postMessage } from '@/server/chat';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, readJson, str } from '@/server/http';

/** The town square as the Storyteller sees it: never a private chat's words. */
export async function GET(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const after = new URL(req.url).searchParams.get('after') ?? undefined;
    return json(await messagesFor(db, gameId, 'st', after));
  });
}

/** The Storyteller posts in the town square, day or night. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { body } = await readJson(req, v => ({ body: str(obj(v), 'body', MAX_MESSAGE + 100) }));
    const r = await postMessage(db, gameId, 'st', { conversationId: null, body });
    await ring(r.ring);
    return json({ ok: true });
  });
}
