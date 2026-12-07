import { seatPositions, shortName } from '@/components/table/layout';

const at = (p: { x: number; y: number }) => [Number(p.x.toFixed(6)) + 0, Number(p.y.toFixed(6)) + 0];

describe('seatPositions', () => {
  it('puts seat 1 at the top and goes clockwise', () => {
    const p = seatPositions(8);
    expect(p).toHaveLength(8);
    expect(at(p[0])).toEqual([0, -1]);
    expect(at(p[2])).toEqual([1, 0]);
    expect(at(p[4])).toEqual([0, 1]);
    expect(at(p[6])).toEqual([-1, 0]);
  });
  it('gives every seat its own place, from 3 to 15 players', () => {
    for (const n of [3, 4, 5, 15]) {
      const p = seatPositions(n);
      expect(p).toHaveLength(n);
      expect(at(p[0])).toEqual([0, -1]);
      expect(new Set(p.map(q => at(q).join(','))).size).toBe(n);
    }
    expect(seatPositions(0)).toEqual([]);
  });
  it('spaces the seats evenly along a stretched table, so names never crowd at its ends', () => {
    for (const [rx, ry] of [[250, 112], [78, 138]]) {
      for (const n of [5, 9, 15]) {
        const p = seatPositions(n, rx / ry);
        expect(at(p[0])).toEqual([0, -1]);
        const gaps = p.map((a, i) => {
          const b = p[(i + 1) % n];
          return Math.hypot((b.x - a.x) * rx, (b.y - a.y) * ry);
        });
        // Neighbours are close to the same distance apart all the way round. (Spaced by angle
        // instead, the nearest pair sat about half as far apart as the furthest.) With few seats
        // the straight line across a narrow end is shorter than the walk around it, so allow more.
        expect(Math.min(...gaps) / Math.max(...gaps)).toBeGreaterThan(n >= 9 ? 0.85 : 0.7);
        // Still clockwise from the top: the second seat is to the right of the first.
        expect(p[1].x).toBeGreaterThan(0);
      }
    }
  });
});

describe('shortName', () => {
  it('cuts a long name with an ellipsis', () => {
    expect(shortName('Bartholomew', 8)).toBe('Barthol…');
    expect(shortName('Bartholomew', 8)).toHaveLength(8);
  });
  it('leaves a name that fits alone', () => {
    expect(shortName('Ann', 8)).toBe('Ann');
    expect(shortName('Eightchr', 8)).toBe('Eightchr');
  });
});
