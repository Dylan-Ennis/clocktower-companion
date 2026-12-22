import type { NextRequest } from 'next/server';
import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { AppError } from '@/server/errors';
import { moveLobbySeat, releaseSeat, removeLobbySeat, reorderSeats } from '@/server/games';
import { handle, int, json, obj, readJson, str, strArray } from '@/server/http';

/** Set the clockwise order in the currently occupied slots. */
export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatIds } = await readJson(req, v => ({ seatIds: strArray(obj(v), 'seatIds') }));
    await reorderSeats(db, gameId, seatIds);
    return json({ ok: true });
  });
}

/** Move a player to a particular number before the game starts. */
export async function PATCH(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { seatId, seatNumber } = await readJson(req, v => {
      const o = obj(v);
      return { seatId: str(o, 'seatId'), seatNumber: int(o, 'seatNumber') };
    });
    const result = await moveLobbySeat(db, gameId, seatId, seatNumber);
    await ring(result.ring);
    return json({ ok: true });
  });
}

/** Release a seat so its player can rejoin from another phone; with remove=1, remove a mistaken lobby join. */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const seatId = req.nextUrl.searchParams.get('seatId');
    if (!seatId) throw new AppError('BAD_REQUEST', 'seatId is required');
    if (req.nextUrl.searchParams.get('remove') === '1') await ring((await removeLobbySeat(db, gameId, seatId)).ring);
    else await releaseSeat(db, gameId, seatId);
    return json({ ok: true });
  });
}
