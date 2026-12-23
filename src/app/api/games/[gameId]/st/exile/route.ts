import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { callExile, closeExile, recordExile, undoExile } from '@/server/exile';
import { bool, handle, int, json, obj, oneOf, optStr, readJson, str } from '@/server/http';

/** Exiling a Traveller: `record` a show of hands (in person), `call` and `close` one on the phones (online), or `undo` one. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const run = await readJson(req, v => {
      const o = obj(v);
      const action = oneOf(o, 'action', ['record', 'call', 'close', 'undo'] as const);
      if (action === 'undo') {
        const exileId = str(o, 'exileId', 64);
        return () => undoExile(db, gameId, exileId);
      }
      if (action === 'close') {
        const survives = bool(o, 'survives');
        const passes = bool(o, 'passes');
        return () => closeExile(db, gameId, survives, passes);
      }
      const travellerSeatId = str(o, 'travellerSeatId', 64);
      if (action === 'call') return () => callExile(db, gameId, travellerSeatId, 'st');
      const input = { travellerSeatId, calledBySeatId: optStr(o, 'calledBySeatId', 64), supportCount: int(o, 'supportCount'), survives: bool(o, 'survives') };
      return () => recordExile(db, gameId, input);
    });
    const r = await run();
    await ring(r.ring);
    return json({ ok: true });
  });
}
