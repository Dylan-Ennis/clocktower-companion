import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, readJson, setupDraft } from '@/server/http';
import { saveSetupDraft } from '@/server/setup';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const result = await saveSetupDraft(db, gameId, await readJson(req, setupDraft));
    await ring(result.ring);
    return json({ ok: true });
  });
}
