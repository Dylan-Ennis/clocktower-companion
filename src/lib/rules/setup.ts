export interface Distribution {
  townsfolk: number;
  outsider: number;
  minion: number;
  demon: number;
}

/** Official Trouble Brewing setup counts: [townsfolk, outsider, minion, demon]. */
const TABLE: Record<number, [number, number, number, number]> = {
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
  if (!row) throw new RangeError(`Player count must be a whole number from 5 to 15, got ${playerCount}`);
  const [townsfolk, outsider, minion, demon] = row;
  const shift = opts.baronInPlay ? 2 : 0;
  return { townsfolk: townsfolk - shift, outsider: outsider + shift, minion, demon };
}
