import { newRoomCode, newGroupCode, newSecret, hashSecret, normalizeCode, cleanName, nameKey, newChannelKey } from '@/server/codes';
import { AppError, httpStatus } from '@/server/errors';

describe('codes', () => {
  it('room codes are 4 unambiguous letters', () => {
    for (let i = 0; i < 200; i++) expect(newRoomCode()).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);
  });
  it('group codes are 6 unambiguous characters', () => {
    for (let i = 0; i < 200; i++) expect(newGroupCode()).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
  });
  it('secrets are 32 random bytes in base64url', () => {
    const a = newSecret();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newSecret()).not.toBe(a);
  });
  it('hashSecret is sha256 hex', () => {
    expect(hashSecret('a')).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
  });
  it('normalizeCode trims and uppercases', () => {
    expect(normalizeCode('  abcd ')).toBe('ABCD');
  });
});

describe('names', () => {
  it('cleanName trims and collapses spaces', () => {
    expect(cleanName('  Mike   R. ')).toBe('Mike R.');
  });
  it('nameKey is case- and space-insensitive', () => {
    expect(nameKey('MIKE  r.')).toBe('mike r.');
  });
  it.each(['', '   ', 'x'.repeat(25)])('rejects %j', bad => {
    expect(() => cleanName(bad)).toThrow(AppError);
    try { cleanName(bad); } catch (e) { expect((e as AppError).code).toBe('INVALID_NAME'); }
  });
});

describe('errors', () => {
  it('maps codes to HTTP statuses', () => {
    expect(httpStatus('NOT_FOUND')).toBe(404);
    expect(httpStatus('FORBIDDEN')).toBe(403);
    expect(httpStatus('BAD_REQUEST')).toBe(400);
    expect(httpStatus('INVALID_NAME')).toBe(400);
    expect(httpStatus('NAME_TAKEN')).toBe(409);
  });
});

describe('newChannelKey', () => {
  it('is 64 hex characters, so it can never spell a character name', () => {
    const a = newChannelKey();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(newChannelKey()).not.toBe(a);
  });
});
