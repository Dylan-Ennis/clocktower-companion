import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { AppError } from '@/server/errors';
import { handle, json, obj, oneOf, optStr, readJson, str } from '@/server/http';
import { saveRuling, type Ruling } from '@/server/storytellerRulings';

function readRuling(value: unknown): Ruling {
  const input = obj(value);
  const kind = oneOf(input, 'kind', ['roles', 'note', 'death', 'death_effect', 'execution', 'undo_execution']);
  if (kind === 'roles') {
    if (!Array.isArray(input.changes) || input.changes.length === 0 || input.changes.length > 15) {
      throw new AppError('BAD_REQUEST', 'Choose the seats to change');
    }
    return { kind, changes: input.changes.map(value => {
      const change = obj(value);
      return {
        seatId: str(change, 'seatId', 64), characterId: str(change, 'characterId', 64),
        alignment: oneOf(change, 'alignment', ['good', 'evil']),
      };
    }) };
  }
  const seatId = str(input, 'seatId', 64);
  if (kind === 'death_effect') return { kind, seatId, targetSeatId: input.targetSeatId === null ? null : str(input, 'targetSeatId', 64) };
  if (kind === 'note') return { kind, seatId, note: str(input, 'note', 500) };
  if (kind === 'undo_execution') return { kind, seatId };
  const sourceSeatId = optStr(input, 'sourceSeatId', 64) ?? undefined;
  if (kind === 'execution') return { kind, seatId, sourceSeatId };
  return { kind, seatId, sourceSeatId, cause: oneOf(input, 'cause', ['demon_kill', 'ability', 'other']) };
}

export async function POST(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { ruling, phase } = await readJson(req, value => ({
      ruling: readRuling(value), phase: str(obj(value), 'phase', 20),
    }));
    await ring((await saveRuling(db, gameId, ruling, phase)).ring);
    return json({ ok: true });
  });
}
