import { storage } from '@/lib/client/api';

/**
 * A player's private notes for a game. They live in this phone's own storage and are never sent
 * anywhere: nobody else, the Storyteller included, can read them.
 */
export const NOTES_KEY = 'cc_notes';
/** The most characters in a player's line, and in the free box. */
export const NOTE_MAX = 60;
export const FREE_MAX = 2000;
/** Notes for older games are dropped. */
export const GAMES_KEPT = 5;

/** `seats` is keyed by seat number. */
export type GameNotes = { seats: Record<number, string>; free: string };
export type StoredNotes = Record<string, GameNotes & { savedAt: number }>;

const cut = (text: string, max: number) => [...text].slice(0, max).join('');

/** `all` with this game's notes replaced, cut to the limits, and only the newest games kept. */
export function withNotes(all: StoredNotes, gameId: string, notes: GameNotes, nowMs: number): StoredNotes {
  const seats: Record<number, string> = {};
  for (const [seat, text] of Object.entries(notes.seats)) {
    if (typeof text === 'string' && text) seats[Number(seat)] = cut(text, NOTE_MAX);
  }
  const next: StoredNotes = { ...all, [gameId]: { seats, free: cut(notes.free, FREE_MAX), savedAt: nowMs } };
  const newest = Object.entries(next).sort((a, b) => b[1].savedAt - a[1].savedAt).slice(0, GAMES_KEPT);
  return Object.fromEntries(newest);
}

export function loadNotes(gameId: string): GameNotes {
  const mine = storage.get<StoredNotes>(NOTES_KEY)?.[gameId];
  return { seats: { ...(mine?.seats ?? {}) }, free: typeof mine?.free === 'string' ? mine.free : '' };
}

export function saveNotes(gameId: string, notes: GameNotes): void {
  storage.set(NOTES_KEY, withNotes(storage.get<StoredNotes>(NOTES_KEY) ?? {}, gameId, notes, Date.now()));
}
