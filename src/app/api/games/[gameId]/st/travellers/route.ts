import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, oneOf, optStr, readJson, str } from '@/server/http';
import { addTraveller, removeTraveller } from '@/server/travellers';

type Context = { params: Promise<{ gameId: string }> };

export async function POST(req: Request, ctx: Context) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const input = await readJson(req, value => {
      const o = obj(value);
      return {
        playerName: str(o, 'playerName', 24),
        roleName: optStr(o, 'roleName', 80),
        ability: optStr(o, 'ability', 500),
        travellerType: optStr(o, 'travellerType', 40),
        alignment: oneOf(o, 'alignment', ['good', 'evil'] as const),
      };
    });
    const { seatId, ring: keys } = await addTraveller(db, gameId, input);
    await ring(keys);
    return json({ seatId }, { status: 201 });
  });
}

export async function DELETE(req: Request, ctx: Context) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const seatId = await readJson(req, value => str(obj(value), 'seatId', 40));
    const result = await removeTraveller(db, gameId, seatId);
    await ring(result.ring);
    return json({ ok: true });
  });
}
