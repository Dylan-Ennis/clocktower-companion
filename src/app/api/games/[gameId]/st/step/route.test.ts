import { moduleFor } from '@/lib/characters/abilities/registry';
import { resolution } from '@/lib/characters/abilities/resolution';
import { hashSecret } from '@/server/codes';
import type { Db } from '@/server/db';
import { cookieNames } from '@/server/http';
import { openNight } from '@/server/night';
import { nightView, type NightRowCharacter } from '@/server/nightSt';
import { startedGame } from '@/server/nightTestKit';
import { createTestDb } from '@/server/testDb';
import { POST } from './route';

// The Grandmother has nothing to choose and no step on the first night, so she is lent one here: a death the Fool survived.
const grandmother = moduleFor('grandmother');
const own = grandmother.resolve;
const before = process.env.ALLOW_UNRELEASED_SCRIPTS;
let db: Db;
beforeEach(async () => {
  process.env.ALLOW_UNRELEASED_SCRIPTS = '1';
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ''); // no doorbell
  db = await createTestDb();
  (globalThis as { __ccDb?: Promise<Db> }).__ccDb = Promise.resolve(db);
});
afterEach(() => {
  delete (globalThis as { __ccDb?: Promise<Db> }).__ccDb;
  grandmother.resolve = own;
  vi.unstubAllEnvs();
  if (before === undefined) delete process.env.ALLOW_UNRELEASED_SCRIPTS;
  else process.env.ALLOW_UNRELEASED_SCRIPTS = before;
});

it('takes the suggestion exactly as the screen received it, with who stopped the death, what that used up, and who only changed sides', async () => {
  const g = await startedGame(db, ['grandmother', 'fool', 'sailor', 'innkeeper', 'pacifist', 'mastermind', 'zombuul'], { scriptId: 'bad-moon-rising' });
  const fool = g.seatOf('fool').id;
  grandmother.resolve = () => resolution('blocked', {
    blockedBy: 'fool', effects: [{ seatId: fool, effect: 'used', sourceSeatId: fool, sourceCharacterId: 'fool', needsLiveSource: false }],
    roleChanges: [{ seatId: fool, toCharacterId: 'fool', toAlignment: 'evil', alignmentOnly: true }],
  });
  await openNight(db, g.gameId);
  await db.query('update games set st_code_hash = $2 where id = $1', [g.gameId, hashSecret('st-code')]);
  const { prefill } = (await nightView(db, g.gameId)).rows
    .find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === 'grandmother')!.step!;

  const post = (result: unknown) => POST(new Request('http://test/api/step', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `${cookieNames.st(g.gameId)}=st-code` },
    body: JSON.stringify({ seatId: g.seatOf('grandmother').id, result }),
  }), { params: Promise.resolve({ gameId: g.gameId }) });

  expect((await post({ ...prefill, blockedBy: 'sailor' })).status).toBe(400);
  expect((await post(prefill)).status).toBe(200);
  const { rows } = await db.query('select outcome::text as outcome, blocked_by_character_id from night_actions where game_id = $1', [g.gameId]);
  expect(rows).toEqual([{ outcome: 'blocked', blocked_by_character_id: 'fool' }]);
});
