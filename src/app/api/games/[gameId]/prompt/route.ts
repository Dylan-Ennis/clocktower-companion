import { requireSeat } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, optStr, readJson, str, strArray } from '@/server/http';
import { openPrompt, submitPrompt } from '@/server/nightPhone';

/** This phone's open prompt (fetched only after the player taps the shared card). */
export async function GET(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    return json({ prompt: await openPrompt(db, seat) });
  });
}

/** Submits the player's choice. The answer never echoes it back. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    const seat = await requireSeat(db, req, gameId);
    const input = await readJson(req, v => {
      const o = obj(v);
      return {
        promptId: str(o, 'promptId', 64), targetSeatIds: strArray(o, 'targetSeatIds', 15), characterId: optStr(o, 'characterId', 64),
        displayedHeader: o.displayedHeader === undefined ? undefined : optStr(o, 'displayedHeader', 500),
      };
    });
    const r = await submitPrompt(db, seat, input);
    await ring(r.ring);
    return json({ ok: true });
  });
}
