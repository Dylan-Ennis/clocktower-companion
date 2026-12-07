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
