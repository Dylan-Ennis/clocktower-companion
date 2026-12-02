import { createHash, randomBytes, randomInt } from 'node:crypto';
import { AppError } from '@/server/errors';

const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const GROUP_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_NAME = 24;

const defaultRng = () => randomInt(0, 2 ** 32) / 2 ** 32;

function code(alphabet: string, length: number, rng: () => number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[Math.floor(rng() * alphabet.length)];
  return out;
}

export const newRoomCode = (rng: () => number = defaultRng) => code(ROOM_ALPHABET, 4, rng);
export const newGroupCode = (rng: () => number = defaultRng) => code(GROUP_ALPHABET, 6, rng);

export function newSecret(): string {
  return randomBytes(32).toString('base64url');
}

/** A doorbell channel name. Hex, so it can never happen to spell a character name. */
export function newChannelKey(): string {
  return randomBytes(32).toString('hex');
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function normalizeCode(input: string): string {
  return input.trim().toUpperCase();
}

export function cleanName(input: string): string {
  const name = input.trim().replace(/\s+/g, ' ');
  if (name.length === 0 || name.length > MAX_NAME) {
    throw new AppError('INVALID_NAME', `Names must be 1 to ${MAX_NAME} characters`);
  }
  return name;
}

export function nameKey(input: string): string {
  return cleanName(input).toLowerCase();
}
