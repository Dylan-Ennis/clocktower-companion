import type { Db } from '@/server/db';
import { hashSecret, newGroupCode, newSecret, normalizeCode } from '@/server/codes';
import { AppError } from '@/server/errors';
import { isUniqueViolation } from '@/server/sql';

const MAX_GROUP_NAME = 40;

export async function createGroup(db: Db, name: string): Promise<{ groupId: string; groupCode: string; adminCode: string }> {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean || clean.length > MAX_GROUP_NAME) throw new AppError('BAD_REQUEST', `Group names must be 1 to ${MAX_GROUP_NAME} characters`);
  const adminCode = newSecret();
  for (let attempt = 0; attempt < 10; attempt++) {
    const groupCode = newGroupCode();
    try {
      const { rows: [row] } = await db.query<{ id: string }>(
        'insert into groups (name, group_code, admin_code_hash) values ($1, $2, $3) returning id',
        [clean, groupCode, hashSecret(adminCode)],
      );
      return { groupId: row.id, groupCode, adminCode };
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  }
  throw new Error('Could not allocate a unique group code');
}

export async function groupByCode(db: Db, code: string): Promise<{ id: string; name: string; groupCode: string } | null> {
  const { rows } = await db.query<{ id: string; name: string; group_code: string }>(
    'select id, name, group_code from groups where group_code = $1',
    [normalizeCode(code)],
  );
  return rows[0] ? { id: rows[0].id, name: rows[0].name, groupCode: rows[0].group_code } : null;
}

export async function isGroupAdmin(db: Db, groupId: string, adminCode: string | undefined): Promise<boolean> {
  if (!adminCode) return false;
  const { rows } = await db.query('select 1 from groups where id = $1 and admin_code_hash = $2', [groupId, hashSecret(adminCode)]);
  return rows.length === 1;
}
