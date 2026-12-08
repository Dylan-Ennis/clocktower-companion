import { createTestDb } from '@/server/testDb';
import { createGroup, groupByCode, isGroupAdmin } from '@/server/groups';
import { createPlayer, suggestPlayers, getPlayer, playerNamed } from '@/server/players';
import type { Db } from '@/server/db';

let db: Db;
beforeEach(async () => { db = await createTestDb(); });

const errCode = async (p: Promise<unknown>) => p.then(() => 'no error', (e: { code?: string }) => e.code);

describe('groups', () => {
  it('stores only a hash of the admin code', async () => {
    const g = await createGroup(db, 'Tuesday Clocktower');
    const { rows: [row] } = await db.query<{ admin_code_hash: string }>('select admin_code_hash from groups');
    expect(row.admin_code_hash).not.toBe(g.adminCode);
    expect(await isGroupAdmin(db, g.groupId, g.adminCode)).toBe(true);
    expect(await isGroupAdmin(db, g.groupId, 'wrong')).toBe(false);
    expect(await isGroupAdmin(db, g.groupId, undefined)).toBe(false);
  });
  it('finds a group by code in any case', async () => {
    const g = await createGroup(db, 'Tuesday');
    expect(await groupByCode(db, g.groupCode.toLowerCase())).toEqual({ id: g.groupId, name: 'Tuesday', groupCode: g.groupCode });
    expect(await groupByCode(db, 'ZZZZZZ')).toBeNull();
  });
});

describe('players', () => {
  it('names are unique per group, ignoring case and spacing', async () => {
    const g = await createGroup(db, 'G');
    await createPlayer(db, g.groupId, 'Mike R.');
    expect(await errCode(createPlayer(db, g.groupId, 'mike  r.'))).toBe('NAME_TAKEN');
  });
  it('the same name is fine in another group', async () => {
    const a = await createGroup(db, 'A');
    const b = await createGroup(db, 'B');
    await createPlayer(db, a.groupId, 'Mike R.');
    await expect(createPlayer(db, b.groupId, 'Mike R.')).resolves.toMatchObject({ displayName: 'Mike R.' });
  });
  it('suggests matching names from the group', async () => {
    const g = await createGroup(db, 'G');
    await createPlayer(db, g.groupId, 'Mike R.');
    await createPlayer(db, g.groupId, 'Anna');
    expect((await suggestPlayers(db, g.groupId, 'mi')).map(p => p.displayName)).toEqual(['Mike R.']);
    expect((await suggestPlayers(db, g.groupId, '')).map(p => p.displayName)).toEqual(['Anna', 'Mike R.']);
  });
  it('playerNamed finds a name typed in full, whatever the capitals or spacing', async () => {
    const g = await createGroup(db, 'G');
    const mike = await createPlayer(db, g.groupId, 'Mike R.');
    const anna = await createPlayer(db, g.groupId, 'Anna');
    expect(await playerNamed(db, g.groupId, 'Anna')).toEqual(anna);
    expect(await playerNamed(db, g.groupId, '  anna ')).toEqual(anna);
    expect(await playerNamed(db, g.groupId, 'MIKE   r.')).toEqual(mike);
  });
  it('playerNamed gives nothing for part of a name, an empty name or a name too long to be one', async () => {
    const g = await createGroup(db, 'G');
    await createPlayer(db, g.groupId, 'Anna');
    for (const typed of ['', ' ', 'a', 'ann', 'nna', 'annaa', 'x'.repeat(200)]) expect(await playerNamed(db, g.groupId, typed), `"${typed}"`).toBeNull();
  });
  it('playerNamed only looks in that group', async () => {
    const a = await createGroup(db, 'A');
    const b = await createGroup(db, 'B');
    await createPlayer(db, a.groupId, 'Anna');
    expect(await playerNamed(db, b.groupId, 'Anna')).toBeNull();
  });
  it('getPlayer only finds players in that group', async () => {
    const a = await createGroup(db, 'A');
    const b = await createGroup(db, 'B');
    const p = await createPlayer(db, a.groupId, 'Anna');
    expect(await getPlayer(db, a.groupId, p.id)).toEqual(p);
    expect(await errCode(getPlayer(db, b.groupId, p.id))).toBe('PLAYER_GONE');
  });
});
