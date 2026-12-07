/**
 * Where each seat sits around the table: points on a unit oval (x and y from -1 to 1, y down),
 * seat 1 at the top, then clockwise, as the players sit. `aspect` is how much wider than tall the
 * drawn oval is (its x radius over its y radius): the seats are spread evenly along that oval's
 * edge, so on a stretched table they don't bunch up at its narrow ends.
 */
export function seatPositions(count: number, aspect = 1): { x: number; y: number }[] {
  if (count <= 0) return [];
  // Walk the edge in small steps, noting how far along it each angle is.
  const STEPS = 1440;
  const point = (angle: number) => ({ x: Math.sin(angle), y: -Math.cos(angle) });
  const along = [0];
  for (let i = 1; i <= STEPS; i++) {
    const a = point(((i - 1) / STEPS) * 2 * Math.PI);
    const b = point((i / STEPS) * 2 * Math.PI);
    along.push(along[i - 1] + Math.hypot((b.x - a.x) * aspect, b.y - a.y));
  }
  const total = along[STEPS];
  let step = 0;
  return Array.from({ length: count }, (_, seat) => {
    const want = (seat / count) * total;
    while (step < STEPS && along[step + 1] < want) step++;
    const part = along[step + 1] > along[step] ? (want - along[step]) / (along[step + 1] - along[step]) : 0;
    return point(((step + part) / STEPS) * 2 * Math.PI);
  });
}

/** A name cut to `max` characters, the last one an ellipsis. */
export function shortName(name: string, max: number): string {
  const chars = [...name];
  return chars.length <= max ? name : `${chars.slice(0, max - 1).join('')}…`;
}
