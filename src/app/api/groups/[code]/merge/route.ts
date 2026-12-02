import { requireGroupAdmin } from '@/server/auth';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { groupByCode } from '@/server/groups';
import { handle, json, obj, readJson, str } from '@/server/http';
import { mergePlayers } from '@/server/merge';

/** Merges two records of the same person. Needs the group's admin code. */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await ctx.params;
    const db = await getDb();
    const group = await groupByCode(db, code);
    if (!group) throw new AppError('NOT_FOUND', 'No group with that code');
    await requireGroupAdmin(db, req, group.id);
    const input = await readJson(req, v => {
      const o = obj(v);
      return { fromPlayerId: str(o, 'fromPlayerId', 64), keepPlayerId: str(o, 'keepPlayerId', 64) };
    });
    await mergePlayers(db, group.id, input);
    return json({ ok: true });
  });
}
