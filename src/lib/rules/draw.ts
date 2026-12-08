import { charactersForScript } from '@/lib/characters';
import { poolFits, tickedByKind } from '@/lib/rules/pool';
import { distributionFor } from '@/lib/rules/setup';

/** Small deterministic PRNG (mulberry32) for reproducible draws in tests. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * "Draw from the bag": a random legal set of characters for the player count. The ST can override
 * any of it. With a `pool` (the characters the ST ticked), only those are drawn; the Baron is left
 * out, or put in, when the pool only fits one way. Throws when the pool can't fill the game
 * (poolShortfall says why).
 */
export function drawBag(scriptId: string, playerCount: number, rng: () => number, pool?: readonly string[]): string[] {
  const characters = charactersForScript(scriptId);
  const ticked = pool ?? characters.map(c => c.id);
  const have = tickedByKind(characters, ticked);
  const take = (team: 'townsfolk' | 'outsider' | 'minion' | 'demon', n: number) => shuffle(have[team], rng).slice(0, n);

  const base = distributionFor(playerCount);
  const demons = take('demon', base.demon);
  let minions = take('minion', base.minion);
  if (pool) {
    const withBaron = poolFits(characters, playerCount, ticked, true);
    const without = poolFits(characters, playerCount, ticked, false);
    if (!withBaron && !without) throw new RangeError('The chosen characters cannot fill this game');
    const others = have.minion.filter(m => m !== 'baron');
    if (minions.includes('baron') && !withBaron) minions = shuffle(others, rng).slice(0, base.minion);
    else if (!minions.includes('baron') && !without) minions = ['baron', ...shuffle(others, rng).slice(0, base.minion - 1)];
  }
  const counts = distributionFor(playerCount, { baronInPlay: minions.includes('baron') });
  const outsiders = take('outsider', counts.outsider);
  const townsfolk = take('townsfolk', counts.townsfolk);
  return shuffle([...demons, ...minions, ...outsiders, ...townsfolk], rng);
}
