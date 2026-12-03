import { describe, expect, it } from 'vitest';
import { nextSky, starField } from './skyState';

describe('nextSky', () => {
  it('the first known phase shows at once (a phone opened mid-day does not replay the move)', () => {
    expect(nextSky(null, 'day')).toEqual({ shown: 'day', animate: false });
    expect(nextSky(null, 'night')).toEqual({ shown: 'night', animate: false });
  });
  it('no change, no move', () => {
    expect(nextSky('night', 'night')).toEqual({ shown: 'night', animate: false });
  });
  it('a real change moves the sky, both ways', () => {
    expect(nextSky('night', 'day')).toEqual({ shown: 'day', animate: true });
    expect(nextSky('day', 'night')).toEqual({ shown: 'night', animate: true });
  });
  it('an unknown phase (still loading) keeps what is shown', () => {
    expect(nextSky('day', null)).toEqual({ shown: 'day', animate: false });
    expect(nextSky(null, null)).toEqual({ shown: null, animate: false });
  });
});

describe('starField', () => {
  it('is the same every time, so every phone draws the same sky', () => {
    expect(starField(16, 7)).toEqual(starField(16, 7));
  });
  it('gives small, faint stars in the upper sky', () => {
    const stars = starField(16, 7);
    expect(stars).toHaveLength(16);
    for (const s of stars) {
      expect(s.x).toBeGreaterThanOrEqual(4);
      expect(s.x).toBeLessThanOrEqual(96);
      expect(s.y).toBeGreaterThanOrEqual(8);
      expect(s.y).toBeLessThanOrEqual(48);
      expect(s.size).toBeGreaterThanOrEqual(1);
      expect(s.size).toBeLessThanOrEqual(2);
      expect(s.opacity).toBeGreaterThan(0);
      expect(s.opacity).toBeLessThanOrEqual(0.85);
    }
  });
});
