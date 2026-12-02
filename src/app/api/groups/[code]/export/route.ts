import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { exportGroup, zipFiles } from '@/server/export';
import { groupByCode } from '@/server/groups';
import { handle } from '@/server/http';

/** Every table as CSV in one zip: this group's finished games only, with no secrets. */
export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await ctx.params;
    const db = await getDb();
    const group = await groupByCode(db, code);
    if (!group) throw new AppError('NOT_FOUND', 'No group with that code');
    const zip = zipFiles(await exportGroup(db, group.id));
    const date = new Date().toISOString().slice(0, 10);
    return new Response(zip as unknown as BodyInit, {
      headers: {
        'cache-control': 'no-store',
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="clocktower-${group.groupCode}-${date}.zip"`,
      },
    });
  });
}
