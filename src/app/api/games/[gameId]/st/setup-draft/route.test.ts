import { getCharacter } from '@/lib/characters';
import { POST as reveal } from '@/app/api/games/[gameId]/reveal/route';
import { GET as storytellerView } from '@/app/api/games/[gameId]/st/route';
import { POST as draw } from '@/app/api/games/[gameId]/st/draw/route';
import { POST as switchScript } from '@/app/api/games/[gameId]/st/script/route';
import { POST as saveSetup } from '@/app/api/games/[gameId]/st/setup/route';
import { POST as start } from '@/app/api/games/[gameId]/st/start/route';
import type { Db } from '@/server/db';
import { createGame, joinGame, listSeats, reorderSeats } from '@/server/games';
import { createGroup } from '@/server/groups';
import { cookieNames } from '@/server/http';
import { createTestDb } from '@/server/testDb';
import { POST } from './route';

const draft = {
  scriptId: 'trouble-brewing', characterIds: ['chef', 'empath', 'monk', 'poisoner', 'imp'],
  drunkShownCharacterId: null, bluffs: [], redHerringSeatNumber: null,
};
let db: Db;
let game: Awaited<ReturnType<typeof createGame>>;

beforeEach(async () => {
  db = await createTestDb();
  (globalThis as { __ccDb?: Promise<Db> }).__ccDb = Promise.resolve(db);
  const { groupId } = await createGroup(db, 'Seat planning');
  game = await createGame(db, { groupId, scriptId: draft.scriptId, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true });
});

afterEach(() => {
  delete (globalThis as { __ccDb?: Promise<Db> }).__ccDb;
});

const context = () => ({ params: Promise.resolve({ gameId: game.gameId }) });
const stCookie = () => `${cookieNames.st(game.gameId)}=${game.stCode}`;
const seatCookie = (token: string) => `${cookieNames.seat(game.gameId)}=${token}`;
const join = (newName: string) => joinGame(db, { roomCode: game.roomCode, player: { newName } });

type Route = (req: Request, ctx: ReturnType<typeof context>) => Promise<Response>;
function post(route: Route, body?: unknown, cookie = stCookie()) {
  return route(new Request('http://test/game', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), context());
}

async function view() {
  const response = await storytellerView(new Request('http://test/st', { headers: { cookie: stCookie() } }), context());
  expect(response.ok).toBe(true);
  return response.json();
}

it('draws every planned role for a lobby with zero players', async () => {
  const response = await post(draw);
  expect(response.ok).toBe(true);
  const result = await response.json();
  expect(result.assignments).toEqual([]);
  expect(new Set(result.characterIds).size).toBe(5);
  expect(await listSeats(db, game.gameId)).toEqual([]);
});

it('saves roles before anyone joins, keeps them private, and deals them by final seat order', async () => {
  expect((await post(POST, draft)).ok).toBe(true);
  expect(await view()).toMatchObject({ setupDraft: draft, seats: [], game: { status: 'lobby' } });

  const phones = [];
  for (const name of ['Ann', 'Bo', 'Cy', 'Di', 'Ed']) phones.push(await join(name));
  const reordered = [phones[1], phones[0], ...phones.slice(2)];
  for (const phone of phones) {
    const response = await post(reveal, undefined, seatCookie(phone.seatToken));
    expect(await response.json()).toEqual({ card: null });
  }

  expect((await post(saveSetup, { draft })).ok).toBe(true);
  await reorderSeats(db, game.gameId, reordered.map(phone => phone.seatId));
  const staleStart = await post(start);
  expect(await staleStart.json()).toMatchObject({ error: 'INVALID_STATE' });

  expect((await post(saveSetup, { draft })).ok).toBe(true);
  expect((await post(start)).ok).toBe(true);
  for (const [index, phone] of reordered.entries()) {
    const response = await post(reveal, undefined, seatCookie(phone.seatToken));
    expect(await response.json()).toMatchObject({ card: { characterName: getCharacter(draft.characterIds[index]).name } });
  }
  expect((await view()).setupDraft).toBeUndefined();
});

it('clears the numbered draft when the script changes and guards against stale writes', async () => {
  expect((await post(POST, draft)).ok).toBe(true);
  expect((await post(switchScript, { scriptId: 'bad-moon-rising' })).ok).toBe(true);
  expect((await view()).setupDraft).toBeUndefined();
  const stale = await post(POST, draft);
  expect(await stale.json()).toMatchObject({ error: 'INVALID_STATE' });
});

it('accepts partial drafts from the Storyteller only', async () => {
  const ann = await join('Ann');
  const partial = { ...draft, characterIds: ['chef', '', '', '', ''] };
  expect((await post(POST, partial, seatCookie(ann.seatToken))).status).toBe(403);
  expect((await post(POST, { ...partial, characterIds: ['sailor', '', '', '', ''] })).status).toBe(400);
  expect((await post(POST, partial)).ok).toBe(true);
  expect((await view()).setupDraft).toEqual(partial);
});

it('requires the Storyteller to validate a changed draft before starting', async () => {
  for (const name of ['Ann', 'Bo', 'Cy', 'Di', 'Ed']) await join(name);
  expect((await post(saveSetup, { draft })).ok).toBe(true);
  expect((await post(POST, draft)).ok).toBe(true);
  expect((await view()).game.status).toBe('setup');

  const changed = { ...draft, characterIds: ['washerwoman', ...draft.characterIds.slice(1)] };
  expect((await post(POST, changed)).ok).toBe(true);
  expect(await (await post(start)).json()).toMatchObject({ error: 'INVALID_STATE' });
  expect((await post(saveSetup, { draft: changed })).ok).toBe(true);
  expect((await post(start)).ok).toBe(true);
  expect(await (await post(POST, draft)).json()).toMatchObject({ error: 'INVALID_STATE' });
});
