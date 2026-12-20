import { storage } from './api';

export type RoleGuesses = Record<number, string>;

/** The viewer's seat is part of the scope, so another seat on this phone has its own guesses. */
export function roleGuessScope(gameId: string, viewerSeat: number): string {
  return `cc_role_guesses:${gameId}:${viewerSeat}:`;
}

export function loadRoleGuesses(scope: string, seats: readonly { seatNumber: number }[]): RoleGuesses {
  const guesses: RoleGuesses = {};
  for (const { seatNumber } of seats) {
    const value = storage.get<unknown>(scope + seatNumber);
    if (typeof value === 'string' && value) guesses[seatNumber] = value;
  }
  return guesses;
}

/** Separate keys let two tabs change different seat guesses without overwriting either choice. */
export function saveRoleGuess(scope: string, seatNumber: number, roleId: string | null): boolean {
  try {
    const key = scope + seatNumber;
    if (roleId === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(roleId));
    return true;
  } catch {
    return false;
  }
}
