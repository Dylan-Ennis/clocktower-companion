import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { gameByRoomCode } from '@/server/games';
import { handle, json } from '@/server/http';

/**
 * What the join screen needs to know about a room code. Deliberately leaves out the group code:
 * that code opens group stats, and a room code is shared with everyone at the table.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ roomCode: string }> }) {
  return handle(async () => {
    const { roomCode } = await ctx.params;
    const db = await getDb();
    const game = await gameByRoomCode(db, roomCode);
    if (!game) throw new AppError('NOT_FOUND', 'No game with that room code');
    const { rows: [g] } = await db.query<{ name: string }>('select name from groups where id = $1', [game.groupId]);
    return json({ gameId: game.id, groupId: game.groupId, groupName: g.name, open: game.status === 'lobby' });
  });
}
