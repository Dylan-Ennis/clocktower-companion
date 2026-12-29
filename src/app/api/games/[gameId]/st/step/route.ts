import type { Alignment } from '@/lib/characters';
import type { DeathCause, EffectKind, StepResult } from '@/lib/characters/abilities/types';
import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { AppError } from '@/server/errors';
import { bool, handle, infoDraft, json, obj, optStr, readJson, str, strArray } from '@/server/http';
import { confirmStep } from '@/server/steps';

function list<T>(value: unknown, key: string, parse: (o: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(value) || value.length > 30) throw new AppError('BAD_REQUEST', `${key} must be a list`);
  return value.map(v => parse(obj(v)));
}

/** The shape of a step's result. Its words need no check here: the service takes only what the step allows. */
function stepResult(v: unknown): StepResult {
  const o = obj(v);
  const seatId = (x: Record<string, unknown>) => str(x, 'seatId', 64);
  return {
    outcome: str(o, 'outcome', 64),
    deaths: list(o.deaths, 'deaths', d => ({ seatId: seatId(d), cause: str(d, 'cause', 64) as DeathCause, unstoppable: bool(d, 'unstoppable') })),
    effects: list(o.effects, 'effects', e => ({ seatId: seatId(e), effect: str(e, 'effect', 64) as EffectKind, endsPhase: optStr(e, 'endsPhase', 8) })),
    revivals: strArray(o, 'revivals'),
    roleChanges: list(o.roleChanges, 'roleChanges', c => ({
      seatId: seatId(c), toCharacterId: str(c, 'toCharacterId', 64), toAlignment: str(c, 'toAlignment', 8) as Alignment,
      ...(bool(c, 'alignmentOnly') ? { alignmentOnly: true as const } : {}),
    })),
    infoFor: list(o.infoFor, 'infoFor', i => ({ seatId: seatId(i), draft: infoDraft(i.draft) })),
    blockedBy: optStr(o, 'blockedBy', 64) ?? undefined,
  };
}

export async function POST(req: Request, ctx: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await ctx.params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const input = await readJson(req, v => {
      const o = obj(v);
      return { seatId: str(o, 'seatId', 64), result: stepResult(o.result), repeat: bool(o, 'repeat'), afterSwap: bool(o, 'afterSwap') };
    });
    const r = await confirmStep(db, gameId, input);
    await ring(r.ring);
    return json({ ok: true });
  });
}
