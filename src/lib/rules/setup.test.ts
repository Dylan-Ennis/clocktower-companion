import { distributionFor, MAX_PLAYERS, MIN_PLAYERS, OFFICIAL_MIN_PLAYERS } from '@/lib/rules/setup';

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
  it.each([2, 16, 7.5, 0])('rejects %s', n => {
    expect(() => distributionFor(n)).toThrow(RangeError);
    expect(() => distributionFor(n)).toThrow('3 to 15');
  });
  it('small games (not an official size): Townsfolk and the Demon only', () => {
    expect(distributionFor(3)).toEqual({ townsfolk: 2, outsider: 0, minion: 0, demon: 1 });
    expect(distributionFor(4)).toEqual({ townsfolk: 3, outsider: 0, minion: 0, demon: 1 });
    expect([MIN_PLAYERS, OFFICIAL_MIN_PLAYERS, MAX_PLAYERS]).toEqual([3, 5, 15]);
  });
});
