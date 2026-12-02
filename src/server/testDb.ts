import { PGlite } from '@electric-sql/pglite';
import { applyMigrations, pgliteDb, type Db } from '@/server/db';

/** A fresh in-memory Postgres with every migration applied. For tests only. */
export async function createTestDb(): Promise<Db> {
  const pg = new PGlite();
  await applyMigrations(pg);
  return pgliteDb(pg);
}
