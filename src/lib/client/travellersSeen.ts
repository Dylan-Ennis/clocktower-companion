/** Which Travellers this phone has read about, so the Travellers button lights up only for someone new. */
const keyOf = (gameId: string) => `travellers-seen:${gameId}`;

export function hasNewTraveller(gameId: string, seatNumbers: number[]): boolean {
  try {
    const seen: unknown = JSON.parse(localStorage.getItem(keyOf(gameId)) ?? '[]');
    return Array.isArray(seen) && seatNumbers.some(n => !seen.includes(n));
  } catch {
    return false;
  }
}

export function markTravellersSeen(gameId: string, seatNumbers: number[]): void {
  try {
    localStorage.setItem(keyOf(gameId), JSON.stringify(seatNumbers));
  } catch {
    // Storage is blocked: the button just never lights up.
  }
}
