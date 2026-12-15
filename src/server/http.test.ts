import { json, handle, readJson, cookieNames, setAuthCookie, nullableBool, oneOf, infoDraft, ravenPreset, votesInput } from '@/server/http';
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

describe('night validators', () => {
  it('nullableBool accepts true, false and null only', () => {
    expect(nullableBool({ p: true }, 'p')).toBe(true);
    expect(nullableBool({ p: false }, 'p')).toBe(false);
    expect(nullableBool({ p: null }, 'p')).toBeNull();
    expect(() => nullableBool({ p: 'yes' }, 'p')).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
    expect(() => nullableBool({}, 'p')).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
  });
  it('oneOf only accepts listed values', () => {
    expect(oneOf({ k: 'dusk' }, 'k', ['dusk', 'triggered'] as const)).toBe('dusk');
    expect(() => oneOf({ k: 'noon' }, 'k', ['dusk', 'triggered'] as const)).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
    expect(() => oneOf({}, 'k', ['dusk'] as const)).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
  });
});

describe('info validators', () => {
  it('infoDraft accepts each shape', () => {
    expect(infoDraft({ type: 'two_players_one_character', playerSeatIds: ['a', 'b'], characterId: 'chef' })).toEqual({ type: 'two_players_one_character', playerSeatIds: ['a', 'b'], characterId: 'chef' });
    expect(infoDraft({ type: 'number', number: 2 })).toEqual({ type: 'number', number: 2 });
    expect(infoDraft({ type: 'character', characterId: 'imp' })).toEqual({ type: 'character', characterId: 'imp' });
    expect(infoDraft({ type: 'characters', characterIds: ['goon', 'lunatic'] })).toEqual({ type: 'characters', characterIds: ['goon', 'lunatic'] });
    expect(infoDraft({ type: 'players', playerSeatIds: ['a'], characterId: 'lunatic' })).toEqual({ type: 'players', playerSeatIds: ['a'], characterId: 'lunatic' });
    expect(infoDraft({ type: 'demon_info' })).toEqual({ type: 'demon_info' });
    expect(infoDraft({ type: 'demon_info', minionSeatIds: ['a', 'b'], bluffIds: ['x', 'y', 'z'] }))
      .toEqual({ type: 'demon_info', minionSeatIds: ['a', 'b'], bluffIds: ['x', 'y', 'z'] });
    expect(() => infoDraft({ type: 'demon_info', minionSeatIds: ['a'] })).toThrow();
    expect(() => infoDraft({ type: 'characters', characterIds: 'goon' })).toThrow();
    expect(infoDraft({ type: 'character', characterId: 'imp', playerSeatId: 'a' })).toEqual({ type: 'character', characterId: 'imp', playerSeatId: 'a' });
    expect(infoDraft({ type: 'grimoire' })).toEqual({ type: 'grimoire' });
  });
  it('infoDraft rejects anything else', () => {
    for (const bad of [{ type: 'secret' }, { type: 'two_players_one_character', playerSeatIds: ['a', 'b', 'c'], characterId: 'chef' }, { type: 'number', number: 1.5 }, 'x', null]) {
      expect(() => infoDraft(bad)).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
    }
  });
  it('ravenPreset needs a default and a map', () => {
    expect(ravenPreset({ default: 'correct', bySeat: { a: 'imp' } })).toEqual({ default: 'correct', bySeat: { a: 'imp' } });
    expect(() => ravenPreset({ default: 'correct', bySeat: 'imp' })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
    expect(() => ravenPreset({ default: 'correct', bySeat: { a: 3 } })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
  });
});

describe('votesInput', () => {
  it('takes a count or a list of yes voters', () => {
    expect(votesInput({ count: 4 })).toEqual({ count: 4 });
    expect(votesInput({ yesSeatIds: ['a', 'b'] })).toEqual({ yesSeatIds: ['a', 'b'] });
    expect(votesInput({ delta: -1 })).toEqual({ delta: -1 });
  });
  it('rejects both, neither, or a bad count', () => {
    for (const bad of [{ count: 4, yesSeatIds: [] }, {}, { count: 'x' }, { yesSeatIds: 'a' }, { delta: 2 }, { delta: 1, count: 1 }]) {
      expect(() => votesInput(bad)).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
    }
  });
});
