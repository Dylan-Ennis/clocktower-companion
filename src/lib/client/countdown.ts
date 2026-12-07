/**
 * Counting down to a moment the server chose. A screen can't trust its own clock (a phone may be
 * minutes or hours off), so it measures the gap to the server's clock once per answer and counts
 * with that.
 */

/** How far the server's clock is ahead of this device's, in milliseconds. */
export function clockOffset(serverNowIso: string, clientNowMs: number): number {
  return Date.parse(serverNowIso) - clientNowMs;
}

/**
 * The offset to count with, given the one in use and a new measurement. Every measurement comes
 * out short by however long the answer took to arrive, so the largest one seen is the nearest to
 * the truth: keeping it stops the timer jumping back a second or two after a slow answer. A
 * measurement more than a few seconds away from the one in use means the device's clock was
 * changed, and starts again.
 */
export function steadyOffset(inUse: number | null, measured: number): number {
  if (inUse === null || Math.abs(measured - inUse) > 5_000) return measured;
  return Math.max(inUse, measured);
}

/** Milliseconds until `endsAtIso` (zero or less once it has passed). */
export function msLeft(endsAtIso: string, offsetMs: number, clientNowMs: number): number {
  return Date.parse(endsAtIso) - (clientNowMs + offsetMs);
}

/** "4:32"; a part second counts as a whole one, so it reads 0:01 until the very end. */
export function formatLeft(ms: number): string {
  if (!(ms > 0)) return "Time's up";
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
