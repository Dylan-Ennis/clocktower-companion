import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { groupByCode } from '@/server/groups';
import { handle, json } from '@/server/http';
import { suggestPlayers } from '@/server/players';

/** Name suggestions for the join screen. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await ctx.params;
    const db = await getDb();
    const group = await groupByCode(db, code);
    if (!group) throw new AppError('NOT_FOUND', 'No group with that code');
    const q = (req.nextUrl.searchParams.get('q') ?? '').slice(0, 24);
    return json({ players: await suggestPlayers(db, group.id, q) });
  });
}
