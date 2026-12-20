import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { handle, json, obj, optStr, readJson, str, strArray } from '@/server/http';
import { saveSetup } from '@/server/setup';
import type { SetupInput } from '@/lib/rules/validateSetup';

/** The setup, and the characters the ST ticked for the draw when the request names them. */
function parseSetup(v: unknown): SetupInput & { pool?: string[] } {
  const o = obj(v);
  if (!Array.isArray(o.assignments) || o.assignments.length > 20) throw new AppError('BAD_REQUEST', 'assignments must be a list');
  const pool = o.pool === undefined || o.pool === null ? undefined : strArray(o, 'pool', 100);
  return {
    assignments: o.assignments.map(a => {
      const x = obj(a);
      return { seatId: str(x, 'seatId', 64), characterId: str(x, 'characterId', 40) };
    }),
    drunkShownCharacterId: optStr(o, 'drunkShownCharacterId', 40),
    bluffs: strArray(o, 'bluffs', 3).filter(Boolean),
    redHerringSeatId: optStr(o, 'redHerringSeatId', 64),
    ...(pool ? { pool } : {}),
  };
}

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    await saveSetup(db, gameId, await readJson(req, parseSetup));
    return json({ ok: true });
  });
}
