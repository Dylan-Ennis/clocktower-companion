import 'server-only';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import type { Pool, PoolClient } from 'pg';

/** Minimal database handle used by every server service. */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Runs fn in a transaction. On a handle already in one, it runs in a savepoint inside it. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}

// ---------------------------------------------------------------- PGlite (tests, local dev)

type PgliteLike = Pick<PGlite, 'query' | 'transaction' | 'exec'>;

/**
 * A handle inside an open transaction. A nested transaction() becomes a savepoint, so a failure
 * inside it rolls back only its own work and the outer transaction carries on.
 */
function inTransaction(query: Db['query']): Db {
  let next = 0;
  const db: Db = {
    query,
    transaction: async fn => {
      const name = `sp_${++next}`;
      await query(`savepoint ${name}`);
      try {
        const result = await fn(db);
        await query(`release savepoint ${name}`);
        return result;
      } catch (err) {
        await query(`rollback to savepoint ${name}`).catch(() => {});
        throw err;
      }
    },
  };
  return db;
}

function pgliteTxDb(tx: { query: PGlite['query'] }): Db {
  return inTransaction(async <T,>(sql: string, params?: unknown[]) => ({ rows: (await tx.query<T>(sql, params)).rows }));
}

export function pgliteDb(pg: PgliteLike): Db {
  return {
    query: async <T,>(sql: string, params?: unknown[]) => ({ rows: (await pg.query<T>(sql, params)).rows }),
    transaction: fn => pg.transaction(tx => fn(pgliteTxDb(tx))),
  };
}

const appliedMigrations = new WeakMap<object, Set<string>>();

/**
 * Applies every file in supabase/migrations in name order. With upTo, only files whose name sorts
 * at or before it. A second call on the same database skips files already applied and applies the rest.
 */
export async function applyMigrations(pg: PgliteLike, opts?: { upTo?: string }): Promise<void> {
  let applied = appliedMigrations.get(pg);
  if (!applied) {
    await pg.exec('create role anon; create role authenticated; create role service_role;');
    applied = new Set();
    appliedMigrations.set(pg, applied);
  }
  const dir = path.join(process.cwd(), 'supabase', 'migrations');
  for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (applied.has(file) || (opts?.upTo !== undefined && file.slice(0, opts.upTo.length) > opts.upTo)) continue;
    await pg.exec(readFileSync(path.join(dir, file), 'utf8'));
    applied.add(file);
  }
}

// ---------------------------------------------------------------- pg (production)

function clientDb(client: PoolClient): Db {
  return inTransaction(async <T,>(sql: string, params?: unknown[]) => ({ rows: (await client.query(sql, params)).rows as T[] }));
}

export function poolDb(pool: Pool): Db {
  return {
    query: async <T,>(sql: string, params?: unknown[]) => ({ rows: (await pool.query(sql, params)).rows as T[] }),
    transaction: async fn => {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await fn(clientDb(client));
        await client.query('commit');
        return result;
      } catch (err) {
        await client.query('rollback').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

// ---------------------------------------------------------------- singleton

const globalForDb = globalThis as unknown as { __ccDb?: Promise<Db> };

async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = await import('pg');
    const { poolConfig } = await import('@/server/dbConfig');
    return poolDb(new Pool(poolConfig(url, process.env.DATABASE_CA_CERT || undefined, { serverless: Boolean(process.env.VERCEL) })));
  }
  if (process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL is not set');
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  await applyMigrations(pg);
  console.warn('[db] DATABASE_URL not set: using an in-memory PGlite database (data is lost on restart)');
  return pgliteDb(pg);
}

export function getDb(): Promise<Db> {
  globalForDb.__ccDb ??= connect().catch(err => {
    globalForDb.__ccDb = undefined;
    throw err;
  });
  return globalForDb.__ccDb;
}
