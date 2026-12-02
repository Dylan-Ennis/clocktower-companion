import { poolConfig } from '@/server/dbConfig';

describe('poolConfig', () => {
  it('strips sslmode from the URL so our TLS settings apply', () => {
    const c = poolConfig('postgresql://u:p@db.example.supabase.com:6543/postgres?sslmode=require&application_name=cc', 'CERT');
    expect(c.connectionString).toBe('postgresql://u:p@db.example.supabase.com:6543/postgres?application_name=cc');
    expect(c.ssl).toEqual({ ca: 'CERT' });
  });
  it('without a CA it encrypts without verifying', () => {
    expect(poolConfig('postgresql://u:p@db.example.com:6543/postgres', undefined).ssl).toEqual({ rejectUnauthorized: false });
  });
  it('localhost needs no TLS', () => {
    expect(poolConfig('postgresql://u:p@localhost:5432/postgres', undefined).ssl).toBeUndefined();
  });
  it('keeps few connections on serverless hosting (Vercel), more elsewhere', () => {
    const url = 'postgresql://u:p@db.example.supabase.com:6543/postgres';
    expect(poolConfig(url, undefined, { serverless: true }).max).toBe(3);
    expect(poolConfig(url, undefined).max).toBe(5);
  });
});
