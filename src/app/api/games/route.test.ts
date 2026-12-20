import { registerScriptFile, type ScriptData } from '@/lib/characters';
import type { Db } from '@/server/db';
import { createGroup } from '@/server/groups';
import { cookieNames } from '@/server/http';
import { createTestDb } from '@/server/testDb';
import { POST } from './route';

// A test-only script that is not playable yet, loaded here only.
const unreleased: ScriptData = {
  id: 'test-unreleased', name: 'Unreleased Test Script', isOfficial: false, playable: false,
  characterIds: [], firstNight: [], otherNights: [],
};
registerScriptFile({ script: unreleased, characters: [] });

let db: Db;
let group: { groupId: string; groupCode: string; adminCode: string };
beforeEach(async () => {
  db = await createTestDb();
  // The route reads the app's database through getDb(): hand it this test database, never a real one.
  (globalThis as { __ccDb?: Promise<Db> }).__ccDb = Promise.resolve(db);
  await db.query(`insert into scripts (id, name, is_official, source_json) values ($1, $2, false, '{}')`, [unreleased.id, unreleased.name]);
  group = await createGroup(db, 'G');
  delete process.env.ALLOW_UNRELEASED_SCRIPTS;
});
afterEach(() => {
  delete (globalThis as { __ccDb?: Promise<Db> }).__ccDb;
  delete process.env.ALLOW_UNRELEASED_SCRIPTS;
});

const create = (scriptId: string) => POST(new Request('http://test/api/games', {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: `${cookieNames.admin(group.groupId)}=${group.adminCode}` },
  body: JSON.stringify({ groupCode: group.groupCode, scriptId, playerCount: 7, storyteller: { newName: 'Story Teller' }, isPractice: false }),
}));

describe('POST /api/games', () => {
  it('refuses a script that is not playable yet', async () => {
    const res = await create(unreleased.id);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'BAD_REQUEST', message: 'That script is not available yet' });
    expect((await db.query('select 1 from games')).rows).toHaveLength(0);
  });
  it('refuses an unknown script the same way', async () => {
    const res = await create('no-such-script');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ message: 'That script is not available yet' });
  });
  it.each(['trouble-brewing', 'bad-moon-rising', 'sects-and-violets'])('starts %s as a regular game without the unreleased-script flag', async scriptId => {
    const res = await create(scriptId);
    expect(res.status).toBe(201);
    const { gameId } = await res.json() as { gameId: string };
    const { rows: [row] } = await db.query('select script_id, is_practice from games where id = $1', [gameId]);
    expect(row).toEqual({ script_id: scriptId, is_practice: false });
  });
  it('takes an unreleased script when ALLOW_UNRELEASED_SCRIPTS is 1, saved as practice', async () => {
    process.env.ALLOW_UNRELEASED_SCRIPTS = '1';
    const res = await create(unreleased.id);
    expect(res.status).toBe(201);
    const { gameId } = await res.json() as { gameId: string };
    const { rows: [row] } = await db.query<{ is_practice: boolean }>('select is_practice from games where id = $1', [gameId]);
    expect(row.is_practice).toBe(true);
  });
});
