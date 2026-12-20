import { charactersForScript } from '@/lib/characters';
import { fittingBags, isShifter, tickedByKind } from '@/lib/rules/pool';
import { canBeShown, distributionFor, shownTeamOf } from '@/lib/rules/setup';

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

/** One item, at random; no draw from the generator when there is only one. */
function pick<T>(items: readonly T[], rng: () => number): T {
  return items.length === 1 ? items[0] : items[Math.floor(rng() * items.length)];
}

/**
 * "Draw from the bag": a random legal set of characters for the player count. The ST can override
 * any of it. With a `pool` (the characters the ST ticked), only those are drawn; a Minion that
 * changes the Outsider count is left out, or put in, when the pool only fits one way.
 * Throws when the pool can't fill the game (poolShortfall says why).
 */
export function drawBag(scriptId: string, playerCount: number, rng: () => number, pool?: readonly string[]): string[] {
  const characters = charactersForScript(scriptId);
  const ticked = pool ?? characters.map(c => c.id);
  const have = tickedByKind(characters, ticked);
  const take = (team: 'townsfolk' | 'outsider' | 'minion' | 'demon', n: number) => shuffle(have[team], rng).slice(0, n);

  const base = distributionFor(playerCount);
  const [firstDemon] = take('demon', base.demon);
  let minions = take('minion', base.minion);
  const fitting = fittingBags(have, playerCount);
  if (!fitting.length) throw new RangeError('The chosen characters cannot fill this game');
  const demon = fitting.some(option => option.demon === firstDemon)
    ? firstDemon
    : pick([...new Set(fitting.map(option => option.demon!))], rng);
  const options = fitting.filter(option => option.demon === demon);
  const drawnShifters = minions.filter(isShifter);
  let shifter: string | null = drawnShifters[0] ?? null;
  if (drawnShifters.length > 1 || minions.length !== base.minion || !options.some(option => option.shiftingMinion === shifter)) {
    const others = have.minion.filter(m => !isShifter(m));
    shifter = options.some(option => option.shiftingMinion === null)
      ? null
      : pick([...new Set(options.map(option => option.shiftingMinion))], rng);
    minions = shifter ? [shifter, ...shuffle(others, rng).slice(0, base.minion - 1)] : shuffle(others, rng).slice(0, base.minion);
  }
  const counts = pick(options.filter(option => option.shiftingMinion === shifter), rng).need;
  const outsiders = take('outsider', counts.outsider);
  const townsfolk = take('townsfolk', counts.townsfolk);
  return shuffle([demon, ...minions, ...outsiders, ...townsfolk], rng);
}

/** Draws the character a player believes they are, using all characters on the script as candidates. */
export function drawShownCharacter(scriptId: string, bag: readonly string[], rng: () => number): string | null {
  const team = bag.map(shownTeamOf).find(Boolean);
  if (!team) return null;
  const inPlay = new Set(bag);
  const candidates = charactersForScript(scriptId).filter(c => canBeShown(team, c, inPlay));
  return candidates.length > 0 ? pick(candidates, rng).id : null;
}
