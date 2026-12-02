import type { NextRequest } from 'next/server';
import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { releaseSeat, removeLobbySeat, reorderSeats } from '@/server/games';
import { handle, json, obj, readJson, strArray } from '@/server/http';

/** Set the seating order (clockwise from seat 1). */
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

/** Release a seat so its player can rejoin from another phone; with remove=1, remove a mistaken lobby join. */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const seatId = req.nextUrl.searchParams.get('seatId');
    if (!seatId) throw new AppError('BAD_REQUEST', 'seatId is required');
    if (req.nextUrl.searchParams.get('remove') === '1') await removeLobbySeat(db, gameId, seatId);
    else await releaseSeat(db, gameId, seatId);
    return json({ ok: true });
  });
}
