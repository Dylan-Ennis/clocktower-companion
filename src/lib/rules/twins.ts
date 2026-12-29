type Side = 'good' | 'evil';

/**
 * Which of a pair is the good twin. `holder` is the player whose character makes the pair, usually the evil
 * one. A character change can leave the holder good, and then their evil twin is the other player.
 */
export function twinSides<T extends { alignment: Side | null }>(holder: T, other: T): { good: T; evil: T } {
  return holder.alignment === 'good' && other.alignment === 'evil' ? { good: holder, evil: other } : { good: other, evil: holder };
}
