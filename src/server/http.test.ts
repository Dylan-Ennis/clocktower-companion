import { json, handle, readJson, cookieNames, setAuthCookie } from '@/server/http';
import { AppError } from '@/server/errors';

describe('http helpers', () => {
  it('json responses are never cached', async () => {
    const res = json({ a: 1 });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ a: 1 });
  });
  it('AppError maps to its status and code', async () => {
    const res = await handle(async () => { throw new AppError('NAME_TAKEN', 'taken', ['x']); });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'NAME_TAKEN', message: 'taken', details: ['x'] });
  });
  it('unexpected errors are 500 without leaking the message', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await handle(async () => { throw new Error('secret table name'); });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'INTERNAL' });
    spy.mockRestore();
  });
  it('readJson rejects bodies the parser refuses', async () => {
    const req = new Request('http://x', { method: 'POST', body: '{"a":1}' });
    await expect(readJson(req, () => { throw new Error('bad'); })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const bad = new Request('http://x', { method: 'POST', body: 'not json' });
    await expect(readJson(bad, v => v)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
  it('auth cookies are httpOnly, lax, path /', () => {
    const res = setAuthCookie(json({}), cookieNames.seat('g1'), 'tok');
    const c = res.headers.get('set-cookie') ?? '';
    expect(c).toContain('cc_seat_g1=tok');
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Lax/i);
    expect(c).toMatch(/Path=\//);
    expect(c).toMatch(/Max-Age=2592000/);
  });
});
