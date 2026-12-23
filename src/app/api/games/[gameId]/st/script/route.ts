import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { requireAvailableScript } from '@/server/games';
import { handle, json, obj, readJson, str, strArray } from '@/server/http';
import { changeGameScript } from '@/server/setup';

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { scriptId, customRoleIds } = await readJson(req, value => {
      const input = obj(value);
      return {
        scriptId: str(input, 'scriptId', 40),
        customRoleIds: input.customRoleIds === undefined ? undefined : strArray(input, 'customRoleIds', 100),
      };
    });
    requireAvailableScript(scriptId);
    const result = await changeGameScript(db, gameId, scriptId, customRoleIds);
    await ring(result.ring);
    return json({ ok: true });
  });
}
