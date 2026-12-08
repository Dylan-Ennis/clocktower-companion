import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { gameByRoomCode } from '@/server/games';
import { handle, json } from '@/server/http';
import { playerNamed } from '@/server/players';

/**
 * "Is this name already in the group?" for the join screen, looked up by room code. Only a name
 * typed in full is answered, so a room code never lets anyone read the group's names.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ roomCode: string }> }) {
  return handle(async () => {
    const { roomCode } = await ctx.params;
    const db = await getDb();
    const game = await gameByRoomCode(db, roomCode);
    if (!game) throw new AppError('NOT_FOUND', 'No game with that room code');
    const q = (req.nextUrl.searchParams.get('q') ?? '').slice(0, 24);
    const player = await playerNamed(db, game.groupId, q);
    return json({ players: player ? [player] : [] });
  });
}
