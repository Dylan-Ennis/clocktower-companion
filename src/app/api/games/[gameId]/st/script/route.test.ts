import { charactersForScript, registerScriptFile, type ScriptData } from '@/lib/characters';
import { GET as phoneView } from '@/app/api/games/[gameId]/me/route';
import { POST as draw } from '@/app/api/games/[gameId]/st/draw/route';
import type { Db } from '@/server/db';
import { createGame, joinGame, listSeats, reorderSeats } from '@/server/games';
import { createGroup } from '@/server/groups';
import { cookieNames } from '@/server/http';
import { saveSetup, startGame } from '@/server/setup';
import { createTestDb } from '@/server/testDb';
import { POST } from './route';

const unreleased: ScriptData = {
  id: 'unreleased-lobby-script', name: 'Unreleased Lobby Script', isOfficial: false, playable: false,
  characterIds: [], firstNight: [], otherNights: [],
};
registerScriptFile({ script: unreleased, characters: [] });

let db: Db;
let game: Awaited<ReturnType<typeof createGame>>;

beforeEach(async () => {
  db = await createTestDb();
  (globalThis as { __ccDb?: Promise<Db> }).__ccDb = Promise.resolve(db);
  vi.stubEnv('ALLOW_UNRELEASED_SCRIPTS', '');
  const { groupId } = await createGroup(db, 'Script switching');
  game = await createGame(db, {
    groupId, scriptId: 'trouble-brewing', playerCount: 7, storyteller: { newName: 'Storyteller' },
    isPractice: false, playMode: 'online',
  });
});

afterEach(() => {
  delete (globalThis as { __ccDb?: Promise<Db> }).__ccDb;
  vi.unstubAllEnvs();
});

const context = () => ({ params: Promise.resolve({ gameId: game.gameId }) });
const storytellerCookie = () => `${cookieNames.st(game.gameId)}=${game.stCode}`;
const playerCookie = (token: string) => `${cookieNames.seat(game.gameId)}=${token}`;
const join = (name: string) => joinGame(db, { roomCode: game.roomCode, player: { newName: name } });
const switchScript = (scriptId: string, cookie = storytellerCookie()) => POST(new Request('http://test/st/script', {
  method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ scriptId }),
}), context());

async function assignTroubleBrewing() {
  for (const name of ['Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gia']) await join(name);
  const seats = await listSeats(db, game.gameId);
  await saveSetup(db, game.gameId, {
    assignments: ['washerwoman', 'fortuneteller', 'empath', 'drunk', 'saint', 'baron', 'imp']
      .map((characterId, index) => ({ characterId, seatId: seats[index].id })),
    drunkShownCharacterId: 'monk', bluffs: ['chef', 'mayor', 'soldier'], redHerringSeatId: seats[0].id,
    pool: ['washerwoman', 'fortuneteller', 'empath', 'drunk', 'saint', 'baron', 'imp'],
  });
}

it('changes the script using the same lobby, room code, and player sessions', async () => {
  const ann = await join('Ann');
  const bo = await join('Bo');
  await reorderSeats(db, game.gameId, [bo.seatId, ann.seatId]);
  const seats = await listSeats(db, game.gameId);

  expect((await switchScript('bad-moon-rising')).ok).toBe(true);

  const { rows } = await db.query('select id, room_code, script_id, status, player_count, play_mode, is_practice from games');
  expect(rows).toEqual([{
    id: game.gameId, room_code: game.roomCode, script_id: 'bad-moon-rising', status: 'lobby',
    player_count: 7, play_mode: 'online', is_practice: false,
  }]);
  expect(await listSeats(db, game.gameId)).toEqual(seats);
  const phone = await phoneView(new Request('http://test/me', { headers: { cookie: playerCookie(ann.seatToken) } }), context());
  expect(await phone.json()).toMatchObject({ screen: 'lobby', displayName: 'Ann', seatNumber: 2 });
  expect((await join('Cy')).gameId).toBe(game.gameId);
});

it('preserves a saved setup on retry and clears it when changing to a different script', async () => {
  await assignTroubleBrewing();
  const oldSeats = await listSeats(db, game.gameId);
  expect((await switchScript('trouble-brewing')).ok).toBe(true);
  expect(await listSeats(db, game.gameId)).toEqual(oldSeats);

  expect((await switchScript('sects-and-violets')).ok).toBe(true);

  expect(await listSeats(db, game.gameId)).toEqual(oldSeats.map(seat => ({ ...seat, currentCharacterId: null })));
  const { rows: [lobby] } = await db.query(`select status, townsfolk_count, outsider_count, minion_count, demon_count from games`);
  expect(lobby).toEqual({ status: 'lobby', townsfolk_count: null, outsider_count: null, minion_count: null, demon_count: null });
  expect((await db.query('select 1 from game_setup')).rows).toHaveLength(0);
  expect((await db.query('select 1 from game_characters')).rows).toHaveLength(0);
  expect((await db.query(`select 1 from seats where starting_character_id is not null or starting_alignment is not null
    or current_alignment is not null or drunk_shown_character_id is not null`)).rows).toHaveLength(0);
  await expect(startGame(db, game.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE' });

  const proposed = await draw(new Request('http://test/st/draw', { method: 'POST', headers: { cookie: storytellerCookie() } }), context());
  expect(proposed.ok).toBe(true);
  const { assignments } = await proposed.json() as { assignments: { seatId: string; characterId: string }[] };
  expect(assignments.map(assignment => assignment.seatId)).toEqual(oldSeats.map(seat => seat.id));
  const scriptCharacters = charactersForScript('sects-and-violets').map(character => character.id);
  expect(scriptCharacters).toEqual(expect.arrayContaining(assignments.map(assignment => assignment.characterId)));
});

it('refuses a change once role cards are dealt', async () => {
  await assignTroubleBrewing();
  await startGame(db, game.gameId);
  const response = await switchScript('bad-moon-rising');
  expect(await response.json()).toMatchObject({ error: 'INVALID_STATE' });
  expect((await db.query('select script_id, status from games')).rows).toEqual([
    { script_id: 'trouble-brewing', status: 'in_progress' },
  ]);
});

it('keeps the script and role cards consistent when a change races with starting', async () => {
  await assignTroubleBrewing();
  const [changed, started] = await Promise.all([
    switchScript('bad-moon-rising'),
    startGame(db, game.gameId).then(() => true, error => {
      expect(error).toMatchObject({ code: 'INVALID_STATE' });
      return false;
    }),
  ]);

  expect(changed.ok).toBe(!started);
  if (started) expect(await changed.json()).toMatchObject({ error: 'INVALID_STATE' });
  expect((await db.query('select script_id, status from games')).rows).toEqual([
    started ? { script_id: 'trouble-brewing', status: 'in_progress' } : { script_id: 'bad-moon-rising', status: 'lobby' },
  ]);
  expect((await db.query(`select 1 from info_given where info_type = 'role'`)).rows).toHaveLength(started ? 7 : 0);
});

it('allows only the Storyteller to change scripts', async () => {
  const ann = await join('Ann');
  expect((await switchScript('bad-moon-rising', playerCookie(ann.seatToken))).status).toBe(403);
  expect((await db.query('select script_id from games')).rows).toEqual([{ script_id: 'trouble-brewing' }]);
});

it.each(['missing-script', unreleased.id])('rejects an unavailable script (%s)', async scriptId => {
  const response = await switchScript(scriptId);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ message: 'That script is not available yet' });
});

it('marks a permitted preview script as practice', async () => {
  await db.query('insert into scripts (id, name, is_official, source_json) values ($1, $2, false, \'{}\')', [unreleased.id, unreleased.name]);
  vi.stubEnv('ALLOW_UNRELEASED_SCRIPTS', '1');
  expect((await switchScript(unreleased.id)).ok).toBe(true);
  expect((await db.query('select script_id, is_practice from games')).rows).toEqual([{ script_id: unreleased.id, is_practice: true }]);
});
