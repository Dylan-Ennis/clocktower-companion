import { getDb } from '@/server/db';
import { gameByRoomCode, joinGame } from '@/server/games';
import { cookieNames, handle, json, obj, playerChoice, readCookie, readJson, setAuthCookie, str } from '@/server/http';

/** Take a seat, or get your own seat back if this phone still holds it. The token lives only in an httpOnly cookie. */
export async function POST(req: Request) {
  return handle(async () => {
    const input = await readJson(req, v => {
      const o = obj(v);
      return { roomCode: str(o, 'roomCode', 10), player: playerChoice(o.player) };
    });
    const db = await getDb();
    const game = await gameByRoomCode(db, input.roomCode);
    const existingSeatToken = game ? readCookie(req, cookieNames.seat(game.id)) : undefined;
    const r = await joinGame(db, { ...input, existingSeatToken });
    return setAuthCookie(json({ gameId: r.gameId, player: r.player }), cookieNames.seat(r.gameId), r.seatToken);
  });
}
