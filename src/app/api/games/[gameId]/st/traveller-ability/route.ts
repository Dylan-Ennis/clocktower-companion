import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { handle, json, readJson } from '@/server/http';
import { travellerActionInput } from '@/server/travellerActionInput';
import { applyTravellerAbility } from '@/server/travellerAbilities';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const action = await readJson(req, travellerActionInput);
    const result = await applyTravellerAbility(db, gameId, action);
    await ring(result.ring);
    return json({ ok: true });
  });
}
