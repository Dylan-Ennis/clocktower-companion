import { charactersForScript } from '@/lib/characters';
import { fittingOutsiderShifts, fittingShift, fittingShifters, isShifter, poolFits, tickedByKind } from '@/lib/rules/pool';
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
  const demons = take('demon', base.demon);
  let minions = take('minion', base.minion);
  if (pool) {
    const withShifter = poolFits(characters, playerCount, ticked, true);
    const without = poolFits(characters, playerCount, ticked, false);
    if (!withShifter && !without) throw new RangeError('The chosen characters cannot fill this game');
    const others = have.minion.filter(m => !isShifter(m));
    const drawnShifters = minions.filter(isShifter);
    // The drawn Minions fit when they hold no shifter and the pool fits without one, or hold one shifter the pool fits with.
    const fits = drawnShifters.length === 0 ? without
      : drawnShifters.length === 1 && fittingShift(have, playerCount, drawnShifters[0]) !== null;
    if (!fits && without) minions = shuffle(others, rng).slice(0, base.minion);
    else if (!fits) minions = [pick(fittingShifters(characters, playerCount, ticked), rng), ...shuffle(others, rng).slice(0, base.minion - 1)];
  }
  const shifts = fittingOutsiderShifts(have, playerCount, minions);
  if (shifts.length === 0) throw new RangeError('The chosen characters cannot fill this game');
  const counts = distributionFor(playerCount, { outsiderShift: pick(shifts, rng) });
  const outsiders = take('outsider', counts.outsider);
  const townsfolk = take('townsfolk', counts.townsfolk);
  return shuffle([...demons, ...minions, ...outsiders, ...townsfolk], rng);
}

/** Draws the character a player believes they are, using all characters on the script as candidates. */
export function drawShownCharacter(scriptId: string, bag: readonly string[], rng: () => number): string | null {
  const team = bag.map(shownTeamOf).find(Boolean);
  if (!team) return null;
  const inPlay = new Set(bag);
  const candidates = charactersForScript(scriptId).filter(c => canBeShown(team, c, inPlay));
  return candidates.length > 0 ? pick(candidates, rng).id : null;
}
