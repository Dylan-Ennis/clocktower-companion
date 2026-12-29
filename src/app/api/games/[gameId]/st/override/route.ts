import { HAND_CONDITIONS } from '@/lib/characters/abilities/effects';
import { requireStoryteller } from '@/server/auth';
import { getDb } from '@/server/db';
import { ring } from '@/server/doorbell';
import { bool, handle, json, obj, oneOf, optStr, readJson, str } from '@/server/http';
import { saveOverride, type Override } from '@/server/overrides';

function readOverride(value: unknown): Override {
  const input = obj(value);
  const kind = oneOf(input, 'kind', ['life', 'role', 'twin', 'condition', 'red_herring', 'ghost_vote']);
  const seatId = str(input, 'seatId', 64);
  switch (kind) {
    case 'life': return { kind, seatId, alive: bool(input, 'alive') };
    case 'role': return {
      kind, seatId, characterId: str(input, 'characterId', 64), alignment: oneOf(input, 'alignment', ['good', 'evil']),
      shownCharacterId: optStr(input, 'shownCharacterId', 64) ?? undefined,
    };
    case 'twin': return { kind, seatId, otherSeatId: input.otherSeatId === null ? null : str(input, 'otherSeatId', 64) };
    case 'condition': return { kind, seatId, condition: oneOf(input, 'condition', HAND_CONDITIONS), on: bool(input, 'on') };
    case 'red_herring': return { kind, seatId };
    case 'ghost_vote': return { kind, seatId, used: bool(input, 'used') };
  }
}

/** The Storyteller corrects something about a player. Players are refused by `requireStoryteller`. */
export async function POST(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  return handle(async () => {
    const { gameId } = await params;
    const db = await getDb();
    await requireStoryteller(db, req, gameId);
    const { override, phase } = await readJson(req, value => ({
      override: readOverride(value), phase: obj(value).phase === null ? null : str(obj(value), 'phase', 20),
    }));
    await ring((await saveOverride(db, gameId, override, phase)).ring);
    return json({ ok: true });
  });
}
