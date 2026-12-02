import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { applyMigrations, pgliteDb, poolDb, type Db } from '@/server/db';

/**
 * A fresh database with every migration applied. For tests only.
 * By default an in-memory PGlite. With TEST_DATABASE_URL set (npm run test:pg), a real
 * PostgreSQL database cloned from the migrated template, so concurrency tests run for real.
 */
export async function createTestDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  if (url) return createPgTestDb(url);
  const pg = new PGlite();
  await applyMigrations(pg);
  return pgliteDb(pg);
}

type Opened = { pool: import('pg').Pool; name: string };
const opened: Opened[] = [];

async function createPgTestDb(url: string): Promise<Db> {
  const { Pool, Client } = await import('pg');
  const { TEMPLATE_DB, withDatabase } = await import('@/test/pgGlobalSetup');
  const name = `cc_${randomBytes(6).toString('hex')}`;
  const admin = new Client({ connectionString: url });
  await admin.connect();
  try {
    // Two clones at the same moment can collide on the template; retry briefly.
    for (let attempt = 0; ; attempt++) {
      try {
        await admin.query(`create database ${name} template ${TEMPLATE_DB}`);
        break;
      } catch (err) {
        if (attempt > 30 || !/being accessed by other users/.test(String((err as Error).message))) throw err;
        await new Promise(r => setTimeout(r, 50 + Math.random() * 100));
      }
    }
  } finally {
    await admin.end();
  }
  const pool = new Pool({ connectionString: withDatabase(url, name), max: 6 });
  opened.push({ pool, name });
  return poolDb(pool);
}

/** Closes and drops every database this test file opened. */
export async function closeTestDbs(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  const done = opened.splice(0);
  await Promise.all(done.map(o => o.pool.end().catch(() => {})));
  if (!url || done.length === 0) return;
  const { Client } = await import('pg');
  const admin = new Client({ connectionString: url });
  await admin.connect();
  try {
    for (const o of done) await admin.query(`drop database if exists ${o.name} with (force)`);
  } finally {
    await admin.end();
  }
}
