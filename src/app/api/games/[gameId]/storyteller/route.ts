import { requireSeat } from '@/server/auth';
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
    const seat = await requireSeat(db, req, gameId);
    return json({ messages: await storytellerThread(db, gameId, seat.id) });
  });
}

export async function POST(req: Request, { params }: Context) {
  return handle(async () => {
    const { gameId } = await params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    const body = await readJson(req, value => str(obj(value), 'body', MAX_MESSAGE));
    await ring((await sendStorytellerMessage(db, gameId, seat.id, body, false)).ring);
    return json({ ok: true }, { status: 201 });
  });
}
