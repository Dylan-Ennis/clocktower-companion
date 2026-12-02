import { charactersForScript, type Team } from '@/lib/characters';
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

/** "Draw from the bag": a random legal set of characters for the player count. The ST can override any of it. */
export function drawBag(scriptId: string, playerCount: number, rng: () => number): string[] {
  const pool = (team: Team) => charactersForScript(scriptId).filter(c => c.team === team).map(c => c.id);
  const take = (team: Team, n: number) => shuffle(pool(team), rng).slice(0, n);

  const base = distributionFor(playerCount);
  const demons = take('demon', base.demon);
  const minions = take('minion', base.minion);
  const counts = distributionFor(playerCount, { baronInPlay: minions.includes('baron') });
  const outsiders = take('outsider', counts.outsider);
  const townsfolk = take('townsfolk', counts.townsfolk);
  return shuffle([...demons, ...minions, ...outsiders, ...townsfolk], rng);
}
