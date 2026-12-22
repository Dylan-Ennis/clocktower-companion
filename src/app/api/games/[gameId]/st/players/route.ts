import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { addLobbyPlayer, resizeLobby } from '@/server/games';
import { handle, int, json, obj, readJson, str } from '@/server/http';
import { removePlayingSeat, restorePlayingSeat } from '@/server/playingSeats';

type Context = { params: Promise<{ gameId: string }> };

export async function POST(req: Request, ctx: Context) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const playerName = await readJson(req, v => str(obj(v), 'playerName', 24));
    const result = await addLobbyPlayer(db, gameId, playerName);
    await ring(result.ring);
    return json({ seatId: result.seatId }, { status: 201 });
  });
}

export async function PUT(req: Request, ctx: Context) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const playerCount = await readJson(req, v => int(obj(v), 'playerCount'));
    const result = await resizeLobby(db, gameId, playerCount);
    await ring(result.ring);
    return json({ ok: true });
  });
}

export async function DELETE(req: Request, ctx: Context) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const seatId = await readJson(req, v => str(obj(v), 'seatId', 40));
    const result = await removePlayingSeat(db, gameId, seatId);
    await ring(result.ring);
    return json({ ok: true });
  });
}

export async function PATCH(req: Request, ctx: Context) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const seatId = await readJson(req, v => str(obj(v), 'seatId', 40));
    const result = await restorePlayingSeat(db, gameId, seatId);
    await ring(result.ring);
    return json({ ok: true });
  });
}
