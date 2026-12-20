import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { groupByCode, isGroupAdmin } from '@/server/groups';
import { cookieNames, handle, json, readCookie } from '@/server/http';
import { groupStats } from '@/server/stats';

/** Stats from the group's finished games. Anyone with the group code may look. */
export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await ctx.params;
    const db = await getDb();
    const group = await groupByCode(db, code);
    if (!group) throw new AppError('NOT_FOUND', 'No group with that code');
    const params = new URL(req.url).searchParams;
    const includePractice = params.get('practice') === '1';
    const scriptId = params.get('script') || null;
    const isAdmin = await isGroupAdmin(db, group.id, readCookie(req, cookieNames.admin(group.id)));
    return json({ ...(await groupStats(db, group.id, { includePractice, scriptId })), isAdmin });
  });
}
