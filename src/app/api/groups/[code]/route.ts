import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { groupByCode, isGroupAdmin } from '@/server/groups';
import { cookieNames, handle, json, readCookie } from '@/server/http';

export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await ctx.params;
    const db = await getDb();
    const group = await groupByCode(db, code);
    if (!group) throw new AppError('NOT_FOUND', 'No group with that code');
    const isAdmin = await isGroupAdmin(db, group.id, readCookie(req, cookieNames.admin(group.id)));
    return json({ ...group, isAdmin });
  });
}
