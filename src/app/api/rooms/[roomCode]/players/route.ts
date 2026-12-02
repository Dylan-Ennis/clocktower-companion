import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { gameByRoomCode } from '@/server/games';
import { handle, json } from '@/server/http';
import { suggestPlayers } from '@/server/players';

/** Name suggestions for the join screen, looked up by room code. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ roomCode: string }> }) {
  return handle(async () => {
    const { roomCode } = await ctx.params;
    const db = await getDb();
    const game = await gameByRoomCode(db, roomCode);
    if (!game) throw new AppError('NOT_FOUND', 'No game with that room code');
    const q = (req.nextUrl.searchParams.get('q') ?? '').slice(0, 24);
    return json({ players: await suggestPlayers(db, game.groupId, q) });
  });
}
