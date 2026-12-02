import type { PoolConfig } from 'pg';

/**
 * pg connection settings for DATABASE_URL. Supabase requires TLS: with a CA certificate the server
 * is verified; without one the connection is encrypted but unverified. An `sslmode` in the URL would
 * override these settings inside pg, so it is removed.
 */
export function poolConfig(url: string, ca: string | undefined, opts: { serverless?: boolean } = {}): PoolConfig {
  const parsed = new URL(url);
  parsed.searchParams.delete('sslmode');
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  return {
    connectionString: parsed.toString(),
    // Serverless hosting runs many short-lived copies of the app; each keeps only a few connections
    // (Supabase's transaction pooler does the real pooling).
    max: opts.serverless ? 3 : 5,
    ssl: local ? undefined : ca ? { ca } : { rejectUnauthorized: false },
  };
}
