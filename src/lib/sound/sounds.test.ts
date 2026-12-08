import { describe, expect, it } from 'vitest';
import { bellStrike, nightSound, townBell } from '@/lib/sound/sounds';

const RATE = 8000; // low, to keep the tests quick; the sounds are made for any rate
const seconds = (s: Float32Array) => s.length / RATE;
const peak = (s: Float32Array) => s.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
const loudness = (s: Float32Array, from: number, to: number) => {
  let sum = 0;
  const a = Math.floor(from * RATE), b = Math.min(s.length, Math.floor(to * RATE));
  for (let i = a; i < b; i++) sum += s[i] * s[i];
  return Math.sqrt(sum / Math.max(1, b - a));
};
/** The pitch of a stretch, from how often the wave crosses zero going up. */
const pitch = (s: Float32Array, from: number, to: number) => {
  let ups = 0;
  const a = Math.floor(from * RATE), b = Math.floor(to * RATE);
  for (let i = a + 1; i < b; i++) if (s[i - 1] < 0 && s[i] >= 0) ups++;
  return ups / (to - from);
};

describe.each([
  ['one bell strike', bellStrike],
  ['the town bell', townBell],
  ['the night sound', nightSound],
])('%s', (_name, make) => {
  const s = make(RATE);
  it('is a few seconds long', () => {
    expect(seconds(s)).toBeGreaterThan(2);
    expect(seconds(s)).toBeLessThan(12);
  });
  it('is loud enough to hear and never clips', () => {
    expect(s.every(Number.isFinite)).toBe(true);
    expect(peak(s)).toBeGreaterThan(0.5);
    expect(peak(s)).toBeLessThanOrEqual(0.95);
  });
  it('starts and ends in silence, so it never clicks', () => {
    expect(Math.abs(s[0])).toBeLessThan(0.01);
    expect(loudness(s, seconds(s) - 0.05, seconds(s))).toBeLessThan(0.01);
  });
  it('is the same every time', () => {
    expect(Array.from(make(RATE).slice(0, 2000))).toEqual(Array.from(s.slice(0, 2000)));
  });
  it('lasts the same time at another rate', () => {
    expect(make(16000).length / 16000).toBeCloseTo(seconds(s), 1);
  });
});

describe('the bell', () => {
  it('rings out: loud when struck, fading after', () => {
    const s = bellStrike(RATE);
    expect(loudness(s, 0, 0.3)).toBeGreaterThan(3 * loudness(s, 1.5, 1.8));
  });
  it('the town bell is struck three times', () => {
    const s = townBell(RATE);
    // Each strike is louder than the moment just before it.
    const strikes = [0, 1, 2, 3, 4, 5, 6].map(i => i * 0.5).filter(t => t === 0 || loudness(s, t, t + 0.1) > 1.5 * loudness(s, t - 0.1, t));
    expect(strikes).toHaveLength(3);
  });
});

describe('the night sound', () => {
  const s = nightSound(RATE);
  it('is one slow bell and nothing after it', () => {
    // Struck once: from then on it only fades.
    for (let t = 0.5; t + 0.5 <= seconds(s); t += 0.5) expect(loudness(s, t, t + 0.5)).toBeLessThan(loudness(s, t - 0.5, t));
    expect(seconds(s)).toBeLessThan(5);
  });
  it('is pitched well below the town bell, which is a little higher than middle C', () => {
    const night = pitch(s, 0.05, 0.5), town = pitch(townBell(RATE), 0.05, 0.5);
    expect(town / night).toBeGreaterThan(1.5);
    expect(town / night).toBeLessThan(1.7);
  });
});
