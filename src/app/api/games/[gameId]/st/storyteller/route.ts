import { requireStoryteller } from '@/server/auth';
import { MAX_MESSAGE } from '@/server/chat';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, readJson, str } from '@/server/http';
import { sendStorytellerMessage, storytellerThread } from '@/server/storytellerRulings';

type Context = { params: Promise<{ gameId: string }> };

export async function GET(req: Request, { params }: Context) {
  return handle(async () => {
    const { gameId } = await params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const seatId = new URL(req.url).searchParams.get('seatId') ?? '';
    return json({ messages: await storytellerThread(db, gameId, seatId) });
  });
}

export async function POST(req: Request, { params }: Context) {
  return handle(async () => {
    const { gameId } = await params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId, body } = await readJson(req, value => {
      const input = obj(value);
      return { seatId: str(input, 'seatId', 64), body: str(input, 'body', MAX_MESSAGE) };
    });
    await ring((await sendStorytellerMessage(db, gameId, seatId, body, true)).ring);
    return json({ ok: true }, { status: 201 });
  });
}
