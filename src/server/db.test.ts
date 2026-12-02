import { createTestDb } from '@/server/testDb';

const groupCount = async (db: Awaited<ReturnType<typeof createTestDb>>) =>
  (await db.query<{ n: number }>('select count(*)::int as n from groups')).rows[0].n;

describe('db layer', () => {
  it('test database has the migrations and seed applied', async () => {
    const db = await createTestDb();
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from characters');
    expect(rows[0].n).toBe(22);
  });

  it('a transaction that throws rolls back', async () => {
    const db = await createTestDb();
    await expect(db.transaction(async tx => {
      await tx.query(`insert into groups (name, group_code, admin_code_hash) values ('g', 'AAAAAA', 'h')`);
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(await groupCount(db)).toBe(0);
  });

  it('nested transaction calls reuse the outer transaction', async () => {
    const db = await createTestDb();
    await expect(db.transaction(async tx => {
      await tx.transaction(async inner => {
        await inner.query(`insert into groups (name, group_code, admin_code_hash) values ('g', 'BBBBBB', 'h')`);
      });
      throw new Error('outer fails');
    })).rejects.toThrow('outer fails');
    expect(await groupCount(db)).toBe(0);
  });
});
