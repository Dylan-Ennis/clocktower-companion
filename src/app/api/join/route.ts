import { getDb } from '@/server/db';
import { joinGame } from '@/server/games';
import { cookieNames, handle, json, obj, playerChoice, readJson, setAuthCookie, str } from '@/server/http';

/** Take a seat. The seat token goes only into an httpOnly cookie. */
export async function POST(req: Request) {
  return handle(async () => {
    const input = await readJson(req, v => {
      const o = obj(v);
      return { roomCode: str(o, 'roomCode', 10), player: playerChoice(o.player) };
    });
    const r = await joinGame(await getDb(), input);
    return setAuthCookie(json({ gameId: r.gameId, player: r.player }), cookieNames.seat(r.gameId), r.seatToken);
  });
}
