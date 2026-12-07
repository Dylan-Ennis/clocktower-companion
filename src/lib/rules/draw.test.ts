import { drawBag, seededRng } from '@/lib/rules/draw';
import { distributionFor } from '@/lib/rules/setup';
import { getCharacter } from '@/lib/characters';

const teamCounts = (ids: string[]) => {
  const c = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  ids.forEach(id => { c[getCharacter(id).team as keyof typeof c]++; });
  return c;
};

describe('drawBag', () => {
  it.each([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])('%s players: counts follow the setup table', n => {
    for (let seed = 1; seed <= 50; seed++) {
      const bag = drawBag('trouble-brewing', n, seededRng(seed * 7919 + n));
      expect(bag).toHaveLength(n);
      expect(new Set(bag).size).toBe(n);
      expect(teamCounts(bag)).toEqual(distributionFor(n, { baronInPlay: bag.includes('baron') }));
    }
  });
  it('the Baron is drawn sometimes, and then adds two outsiders', () => {
    const withBaron = Array.from({ length: 200 }, (_, i) => drawBag('trouble-brewing', 7, seededRng(i + 1)))
      .filter(b => b.includes('baron'));
    expect(withBaron.length).toBeGreaterThan(0);
    withBaron.forEach(b => expect(teamCounts(b).outsider).toBe(2));
  });
  it.each([3, 4])('%s players: Townsfolk and exactly one Demon, no Minion', n => {
    for (let seed = 1; seed <= 50; seed++) {
      const bag = drawBag('trouble-brewing', n, seededRng(seed * 104729 + n));
      expect(bag).toHaveLength(n);
      expect(new Set(bag).size).toBe(n);
      expect(teamCounts(bag)).toEqual({ townsfolk: n - 1, outsider: 0, minion: 0, demon: 1 });
    }
  });
  it('is deterministic for a seed', () => {
    expect(drawBag('trouble-brewing', 9, seededRng(42))).toEqual(drawBag('trouble-brewing', 9, seededRng(42)));
  });
});
