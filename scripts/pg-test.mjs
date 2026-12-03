// A throwaway local PostgreSQL server for `npm run test:pg`. Uses the PostgreSQL binaries
// already installed on this computer; nothing is downloaded.
//   node scripts/pg-test.mjs start          → starts it on port 55432 (creating it if needed)
//   node scripts/pg-test.mjs stop [--remove] → stops it, and with --remove deletes its folder
//   node scripts/pg-test.mjs test [--remove]  → start, run the whole suite against it, stop
// Folder: $PGTEST_DIR, or <os temp>/clocktower-pgtest. Binaries: $PG_BIN, or the default
// Windows install of PostgreSQL 16, or whatever is on PATH.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = process.env.PGTEST_DIR || path.join(os.tmpdir(), 'clocktower-pgtest');
const port = process.env.PGTEST_PORT || '55432';
const winDefault = 'C:/Program Files/PostgreSQL/16/bin';
const bin = process.env.PG_BIN || (process.platform === 'win32' && existsSync(winDefault) ? winDefault : '');
const tool = name => (bin ? path.join(bin, name) : name);
const run = (name, args, stdio = 'inherit') => execFileSync(tool(name), args, { stdio });
/** Asks pg_ctl, rather than trusting a leftover postmaster.pid after a crash. */
const running = () => {
  try { execFileSync(tool('pg_ctl'), ['-D', dir, 'status'], { stdio: 'ignore' }); return true; } catch { return false; }
};

const [command, ...rest] = process.argv.slice(2);
const flag = rest.find(a => a === '--remove');
const vitestArgs = rest.filter(a => a !== '--remove');
const url = `postgres://postgres@localhost:${port}/postgres`;
function start() {
  if (!existsSync(path.join(dir, 'PG_VERSION'))) {
    mkdirSync(dir, { recursive: true });
    run('initdb', ['-D', dir, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--no-locale']);
  }
  if (!running()) {
    // A throwaway test server: no need to make every write durable. Its output goes to server.log,
    // and it must not hold this process's stdio open (the server keeps running after we exit).
    const opts = `-p ${port} -c listen_addresses=localhost -c max_connections=300 -c fsync=off -c synchronous_commit=off -c full_page_writes=off`;
    run('pg_ctl', ['-D', dir, '-o', opts, '-l', path.join(dir, 'server.log'), '-w', 'start'], 'ignore');
  }
}
function stop(remove) {
  if (running()) run('pg_ctl', ['-D', dir, '-m', 'fast', '-w', 'stop']);
  if (remove) {
    rmSync(dir, { recursive: true, force: true });
    console.log(`removed ${dir}`);
  }
}
if (command === 'test') {
  start();
  // Ctrl-C stops the server too.
  process.on('SIGINT', () => { stop(flag === '--remove'); process.exit(130); });
  // --configLoader runner: Vitest 4 can't load vitest.config.ts the default way on Node before 20.19.
  const r = spawnSync('npx', ['vitest', 'run', '--configLoader', 'runner', ...vitestArgs], { stdio: 'inherit', shell: true, env: { ...process.env, TEST_DATABASE_URL: url } });
  stop(flag === '--remove');
  process.exit(r.status ?? 1);
} else if (command === 'start') {
  start();
  console.log(`TEST_DATABASE_URL=${url}`);
} else if (command === 'stop') {
  stop(flag === '--remove');
} else {
  console.log('usage: node scripts/pg-test.mjs start | stop [--remove] | test [--remove]');
  process.exit(1);
}
