import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, obj, oneOf, optStr, readJson } from '@/server/http';
import { WIN_REASONS } from '@/lib/rules/day';
import { endGame } from '@/server/endGame';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const input = await readJson(req, v => {
      const o = obj(v);
      return {
        winningTeam: oneOf(o, 'winningTeam', ['good', 'evil'] as const),
        winReason: oneOf(o, 'winReason', WIN_REASONS),
        notes: optStr(o, 'notes', 1000),
      };
    });
    const r = await endGame(db, gameId, input);
    await ring(r.ring);
    return json({ ok: true });
  });
}
