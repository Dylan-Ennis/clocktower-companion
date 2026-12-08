/**
 * Which sound the table screen plays for a change it sees. Pure: the screen says what it showed
 * before and what it shows now. Only the table screen makes a sound; phones never do.
 */
export type Cue = 'night' | 'timeUp';

/** What the table shows, as far as sounds care. */
export interface Heard {
  status: string;
  phase: string | null;
  /** Whether the day timer has run out; null with no timer, or before the screen has worked it out. */
  timeUp: boolean | null;
}

const isNight = (h: Heard) => h.status === 'in_progress' && !!h.phase?.startsWith('N');

/**
 * - 'night': night has fallen (a day ended, or the game started into its first night).
 * - 'timeUp': the day timer ran out while the screen was watching it.
 * Nothing for the first thing a screen sees, so opening the page never makes a noise.
 */
export function cueFor(before: Heard | null, now: Heard): Cue | null {
  if (!before || now.status !== 'in_progress') return null;
  if (isNight(now)) return isNight(before) ? null : 'night';
  const sameDay = before.status === 'in_progress' && before.phase === now.phase;
  return sameDay && before.timeUp === false && now.timeUp === true ? 'timeUp' : null;
}
