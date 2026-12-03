/** The sky behind the player pages: night or day. Public, so every phone shows the same. */
export type SkyKind = 'night' | 'day';

/**
 * What to show next. The first phase a page learns shows at once (a phone opened mid-day never
 * replays the move); after that, a real change moves the sky. Unknown (still loading) changes nothing.
 */
export function nextSky(shown: SkyKind | null, wanted: SkyKind | null): { shown: SkyKind | null; animate: boolean } {
  if (wanted === null || wanted === shown) return { shown, animate: false };
  return { shown: wanted, animate: shown !== null };
}

export interface Star { x: number; y: number; size: number; opacity: number; delay: number }

/** Faint pin-point stars in the upper sky. Seeded, so every phone (and the server) draws the same ones. */
export function starField(count: number, seed: number): Star[] {
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  const round = (n: number) => Math.round(n * 100) / 100;
  return Array.from({ length: count }, () => ({
    x: round(4 + rand() * 92),
    y: round(8 + rand() * 40),
    size: rand() < 0.25 ? 2 : 1,
    opacity: round(0.3 + rand() * 0.55),
    delay: round(-rand() * 5),
  }));
}
