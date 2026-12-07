/**
 * Where each seat sits around the table: points on a unit oval (x and y from -1 to 1, y down),
 * seat 1 at the top, then clockwise, as the players sit.
 */
export function seatPositions(count: number): { x: number; y: number }[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => {
    const angle = (i / count) * 2 * Math.PI;
    return { x: Math.sin(angle), y: -Math.cos(angle) };
  });
}

/** A name cut to `max` characters, the last one an ellipsis. */
export function shortName(name: string, max: number): string {
  const chars = [...name];
  return chars.length <= max ? name : `${chars.slice(0, max - 1).join('')}…`;
}
