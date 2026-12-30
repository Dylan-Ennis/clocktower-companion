/**
 * Where each seat sits around the table: points on a unit oval (x and y from -1 to 1, y down),
 * seat 1 at the top, then clockwise, as the players sit. `aspect` is how much wider than tall the
 * drawn oval is (its x radius over its y radius): the seats are spread evenly along that oval's
 * edge, so on a stretched table they don't bunch up at its narrow ends.
 */
export function seatPositions(count: number, aspect = 1, fractions?: readonly number[]): { x: number; y: number }[] {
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
  return Array.from({ length: count }, (_, seat) => {
    let step = 0;
    const fraction = fractions?.[seat] ?? seat / count;
    const want = (((fraction % 1) + 1) % 1) * total;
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

/** Persistent perimeter slots: draw coordinates and existing seats must not move when the roster changes. */
export type SeatFractions = Record<number, number>;

export function keepSeatFractions(
  previous: readonly { seatNumber: number }[],
  next: readonly { seatNumber: number }[],
  saved?: SeatFractions,
): SeatFractions {
  const old = saved ?? Object.fromEntries(previous.map((seat, i) => [seat.seatNumber, i / previous.length]));
  const result: SeatFractions = {};
  for (const seat of next) {
    if (Object.hasOwn(old, seat.seatNumber)) result[seat.seatNumber] = old[seat.seatNumber];
  }
  const anchors = next.map((seat, i) => Object.hasOwn(result, seat.seatNumber) ? i : -1).filter(i => i >= 0);
  if (anchors.length === 0) return Object.fromEntries(next.map((seat, i) => [seat.seatNumber, i / next.length]));
  for (let i = 0; i < anchors.length; i++) {
    const start = anchors[i];
    const end = anchors[(i + 1) % anchors.length] + (i === anchors.length - 1 ? next.length : 0);
    const from = result[next[start].seatNumber];
    const to = result[next[end % next.length].seatNumber];
    const arc = ((to - from + 1) % 1) || 1;
    for (let j = start + 1; j < end; j++) {
      result[next[j % next.length].seatNumber] = (from + arc * (j - start) / (end - start)) % 1;
    }
  }
  return result;
}
