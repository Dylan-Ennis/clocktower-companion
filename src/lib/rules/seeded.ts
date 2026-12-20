/**
 * A "random" pick that is the same every time for the same seed, so a night's pre-fill never
 * changes when the screen reloads. Never Math.random.
 */

/** A stable 32-bit hash of a string (FNV-1a, then a final mix so every bit depends on every character). */
function hash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** One of `items`, chosen by the seed (for a night: game id + phase + seat id). */
export function seededPick<T>(seed: string, items: readonly T[]): T {
  if (items.length === 0) throw new RangeError('Nothing to pick from');
  return items[hash(seed) % items.length];
}
