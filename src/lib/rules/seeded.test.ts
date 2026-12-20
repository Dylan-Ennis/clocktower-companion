import { seededPick } from './seeded';

const TEN = Array.from({ length: 10 }, (_, i) => i);

describe('seededPick', () => {
  it('gives the same pick for the same seed, every time', () => {
    const first = seededPick('game:N2:seat', TEN);
    for (let i = 0; i < 100; i++) expect(seededPick('game:N2:seat', TEN)).toBe(first);
  });
  it('picks differently for different seeds', () => {
    const picks = new Set(Array.from({ length: 10 }, (_, i) => seededPick(`game:N${i}:seat`, TEN)));
    expect(picks.size).toBeGreaterThanOrEqual(2);
  });
  it('spreads a two-way pick about evenly, with no pattern from night to night', () => {
    const picks = Array.from({ length: 1000 }, (_, i) => seededPick(`game:N${i}:seat`, ['a', 'b']));
    const a = picks.filter(p => p === 'a').length;
    expect(a).toBeGreaterThan(400);
    expect(a).toBeLessThan(600);
    const changes = picks.filter((p, i) => i > 0 && p !== picks[i - 1]).length;
    expect(changes).toBeGreaterThan(400);
    expect(changes).toBeLessThan(600);
  });
  it('refuses an empty list', () => {
    expect(() => seededPick('x', [])).toThrow(RangeError);
  });
});
