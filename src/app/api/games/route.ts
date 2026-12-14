import { playableScriptIds } from '@/lib/characters';
import { requireGroupAdmin } from '@/server/auth';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { createGame } from '@/server/games';
import { groupByCode } from '@/server/groups';
import { bool, cookieNames, handle, int, json, obj, oneOf, playerChoice, readJson, setAuthCookie, str } from '@/server/http';

/** Create a game in a group. Needs the group's admin cookie; sets the ST cookie for the new game. */
export async function POST(req: Request) {
  return handle(async () => {
    const input = await readJson(req, v => {
      const o = obj(v);
      return {
        groupCode: str(o, 'groupCode', 12),
        scriptId: o.scriptId === undefined ? 'trouble-brewing' : str(o, 'scriptId', 40),
        playerCount: int(o, 'playerCount'),
        storyteller: playerChoice(o.storyteller),
        isPractice: bool(o, 'isPractice'),
        previousGameId: o.previousGameId === undefined ? undefined : str(o, 'previousGameId', 40),
        playMode: o.playMode === undefined ? undefined : oneOf(o, 'playMode', ['in_person', 'online'] as const),
      };
    });
    const db = await getDb();
    const group = await groupByCode(db, input.groupCode);
    if (!group) throw new AppError('NOT_FOUND', 'No group with that code');
    await requireGroupAdmin(db, req, group.id);
    // Scripts not released yet can be started only where ALLOW_UNRELEASED_SCRIPTS is 1 (and save as practice).
    if (!playableScriptIds(process.env.ALLOW_UNRELEASED_SCRIPTS === '1').includes(input.scriptId)) {
      throw new AppError('BAD_REQUEST', 'That script is not available yet');
    }
    const g = await createGame(db, { groupId: group.id, scriptId: input.scriptId, playerCount: input.playerCount, storyteller: input.storyteller, isPractice: input.isPractice, previousGameId: input.previousGameId, playMode: input.playMode });
    // stCode is returned once so the ST can open the grimoire on a second device (secret link).
    return setAuthCookie(json({ gameId: g.gameId, roomCode: g.roomCode, stCode: g.stCode }, { status: 201 }), cookieNames.st(g.gameId), g.stCode);
  });
}
