// Runs once before the suite. With TEST_DATABASE_URL set (npm run test:pg), it builds a fresh
// template database with every migration applied; each test then clones it.
// TEST_DATABASE_URL must point at a throwaway server: every database named cc_* on it is dropped.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';

export const TEMPLATE_DB = 'cc_template';

export function withDatabase(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return;
  const admin = new Client({ connectionString: url });
  await admin.connect();
  try {
    // Leftovers from an earlier run, then the template again (migrations may have changed).
    const { rows } = await admin.query<{ datname: string }>(`select datname from pg_database where datname like 'cc\\_%'`);
    for (const r of rows) await admin.query(`drop database if exists "${r.datname}" with (force)`);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await admin.query(`do $$ begin create role ${role}; exception when duplicate_object then null; end $$`);
    }
    await admin.query(`create database ${TEMPLATE_DB}`);
  } finally {
    await admin.end();
  }
  const tpl = new Client({ connectionString: withDatabase(url, TEMPLATE_DB) });
  await tpl.connect();
  try {
    const dir = path.join(process.cwd(), 'supabase', 'migrations');
    for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
      await tpl.query(readFileSync(path.join(dir, file), 'utf8'));
    }
  } finally {
    await tpl.end();
  }
  console.log('[test:pg] template database ready; tests run on real PostgreSQL');
}
