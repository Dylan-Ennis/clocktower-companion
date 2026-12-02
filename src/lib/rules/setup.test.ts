import { distributionFor } from '@/lib/rules/setup';

const table: Record<number, [number, number, number, number]> = {
  5: [3, 0, 1, 1], 6: [3, 1, 1, 1], 7: [5, 0, 1, 1], 8: [5, 1, 1, 1], 9: [5, 2, 1, 1], 10: [7, 0, 2, 1],
  11: [7, 1, 2, 1], 12: [7, 2, 2, 1], 13: [9, 0, 3, 1], 14: [9, 1, 3, 1], 15: [9, 2, 3, 1],
};

describe('distributionFor', () => {
  it.each(Object.entries(table))('%s players', (n, [t, o, m, d]) => {
    expect(distributionFor(Number(n))).toEqual({ townsfolk: t, outsider: o, minion: m, demon: d });
  });
  it('Baron adds two outsiders', () => {
    expect(distributionFor(5, { baronInPlay: true })).toEqual({ townsfolk: 1, outsider: 2, minion: 1, demon: 1 });
    expect(distributionFor(12, { baronInPlay: true })).toEqual({ townsfolk: 5, outsider: 4, minion: 2, demon: 1 });
  });
  it.each([4, 16, 7.5, 0])('rejects %s', n => {
    expect(() => distributionFor(n)).toThrow(RangeError);
  });
});
