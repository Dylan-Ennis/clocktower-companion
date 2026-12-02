import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { groupByCode, isGroupAdmin } from '@/server/groups';
import { cookieNames, handle, json, obj, readJson, setAuthCookie, str } from '@/server/http';

/** Unlock a group on this browser with its admin code. */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await ctx.params;
    const { adminCode } = await readJson(req, v => ({ adminCode: str(obj(v), 'adminCode', 100).trim() }));
    const db = await getDb();
    const group = await groupByCode(db, code);
    if (!group || !(await isGroupAdmin(db, group.id, adminCode))) {
      throw new AppError('FORBIDDEN', 'That group code and admin code do not match');
    }
    return setAuthCookie(json({ ok: true, groupId: group.id }), cookieNames.admin(group.id), adminCode);
  });
}
