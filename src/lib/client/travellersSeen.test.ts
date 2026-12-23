import { hasNewTraveller, markTravellersSeen } from '@/lib/client/travellersSeen';

let saved: Record<string, string>;
beforeEach(() => {
  saved = {};
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => { saved[k] = v; } });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('is new until opened, per game and per Traveller', () => {
  expect(hasNewTraveller('g1', [])).toBe(false);
  expect(hasNewTraveller('g1', [6])).toBe(true);
  markTravellersSeen('g1', [6]);
  expect(hasNewTraveller('g1', [6])).toBe(false);
  expect(hasNewTraveller('g1', [6, 7])).toBe(true);
  expect(hasNewTraveller('g2', [6])).toBe(true);
});

it('stays quiet when the browser refuses storage or holds nonsense', () => {
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
  expect(hasNewTraveller('g1', [6])).toBe(false);
  expect(() => markTravellersSeen('g1', [6])).not.toThrow();
  vi.stubGlobal('localStorage', { getItem: () => 'nonsense', setItem: () => {} });
  expect(hasNewTraveller('g1', [6])).toBe(false);
});
