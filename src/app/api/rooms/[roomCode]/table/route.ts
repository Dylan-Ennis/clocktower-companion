import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { handle, json } from '@/server/http';
import { tableByRoomCode } from '@/server/table';
import { ring } from '@/server/doorbell';
import { settleDueVoteForRoom } from '@/server/phoneVote';

/**
 * The table everyone may see, for a TV or shared screen: seats, names, who is dead, ghost votes and
 * the day timer. Open to anyone with the room code, so it never carries a character or a team
 * (until the game has ended, when the winner shows), and by night it still shows the table as it
 * stood at dusk.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ roomCode: string }> }) {
  return handle(async () => {
    const { roomCode } = await ctx.params;
    const db = await getDb();
    await ring((await settleDueVoteForRoom(db, roomCode)).ring);
    const table = await tableByRoomCode(db, roomCode);
    if (!table) throw new AppError('NOT_FOUND', 'No game with that room code');
    return json(table);
  });
}
