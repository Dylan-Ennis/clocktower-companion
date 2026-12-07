export interface Distribution {
  townsfolk: number;
  outsider: number;
  minion: number;
  demon: number;
}

/** The fewest and most players a game can have here. */
export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 15;
/** The official game starts at 5 players. Smaller games can be played, but only as practice. */
export const OFFICIAL_MIN_PLAYERS = 5;

/**
 * Setup counts: [townsfolk, outsider, minion, demon]. From 5 players these are the official
 * Trouble Brewing counts. 3 and 4 are not official sizes: the draw deals Townsfolk and the Demon,
 * and the Storyteller may change that to any mix with exactly one Demon.
 */
const TABLE: Record<number, [number, number, number, number]> = {
  3: [2, 0, 0, 1],
  4: [3, 0, 0, 1],
  5: [3, 0, 1, 1],
  6: [3, 1, 1, 1],
  7: [5, 0, 1, 1],
  8: [5, 1, 1, 1],
  9: [5, 2, 1, 1],
  10: [7, 0, 2, 1],
  11: [7, 1, 2, 1],
  12: [7, 2, 2, 1],
  13: [9, 0, 3, 1],
  14: [9, 1, 3, 1],
  15: [9, 2, 3, 1],
};

export function distributionFor(playerCount: number, opts: { baronInPlay?: boolean } = {}): Distribution {
  const row = Number.isInteger(playerCount) ? TABLE[playerCount] : undefined;
  if (!row) throw new RangeError(`Player count must be a whole number from ${MIN_PLAYERS} to ${MAX_PLAYERS}, got ${playerCount}`);
  const [townsfolk, outsider, minion, demon] = row;
  const shift = opts.baronInPlay ? 2 : 0;
  return { townsfolk: townsfolk - shift, outsider: outsider + shift, minion, demon };
}
