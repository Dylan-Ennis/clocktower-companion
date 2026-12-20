import { distributionFor, outsiderShiftsFor, shiftsOf, type Distribution } from '@/lib/rules/setup';

/**
 * The Storyteller's pool for "Draw from the bag": the characters they ticked. It takes the script's
 * characters as a list, so the setup screen can pass the ones it already has.
 */
export interface PoolCharacter { id: string; team: string; name: string }

type Kind = keyof Distribution;
const KINDS: readonly Kind[] = ['townsfolk', 'outsider', 'minion', 'demon'];

/** The ticked characters of each kind. Names that aren't characters of the script count for nothing. */
export function tickedByKind(characters: readonly PoolCharacter[], pool: readonly string[]): Record<Kind, string[]> {
  const ticked = new Set(pool);
  const of = (kind: Kind) => characters.filter(c => c.team === kind && ticked.has(c.id)).map(c => c.id);
  return { townsfolk: of('townsfolk'), outsider: of('outsider'), minion: of('minion'), demon: of('demon') };
}

/** A Minion whose ability changes the number of Outsiders (the Baron). */
export function isShifter(characterId: string): boolean {
  return shiftsOf(characterId).some(s => s !== 0);
}

/** Whether the ticked Townsfolk, Outsiders and Demons can fill these counts. */
export function othersFit(have: Record<Kind, string[]>, need: Distribution): boolean {
  return need.townsfolk >= 0 && need.outsider >= 0 && have.townsfolk.length >= need.townsfolk
    && have.outsider.length >= need.outsider && have.demon.length >= need.demon;
}

/** The legal shifts these characters can make that the ticked pool can fill. */
export function fittingOutsiderShifts(have: Record<Kind, string[]>, playerCount: number, characterIds: readonly string[]): number[] {
  return outsiderShiftsFor(characterIds, playerCount).filter(outsiderShift => othersFit(have, distributionFor(playerCount, { outsiderShift })));
}

/** The first of this shifter's Outsider shifts that the pool can fill, or null. */
export function fittingShift(have: Record<Kind, string[]>, playerCount: number, shifterId: string): number | null {
  const base = distributionFor(playerCount);
  const others = have.minion.filter(m => !isShifter(m));
  if (base.minion < 1 || 1 + others.length < base.minion) return null;
  return fittingOutsiderShifts(have, playerCount, [shifterId]).find(shift => shift !== 0) ?? null;
}

/** The ticked shifters a legal bag can be drawn with (each one in play, the other shifters left out). */
export function fittingShifters(characters: readonly PoolCharacter[], playerCount: number, pool: readonly string[]): string[] {
  const have = tickedByKind(characters, pool);
  return have.minion.filter(m => isShifter(m) && fittingShift(have, playerCount, m) !== null);
}

/** Whether a legal bag can be drawn from the pool with a shifter such as the Baron in play (or with none). */
export function poolFits(characters: readonly PoolCharacter[], playerCount: number, pool: readonly string[], withShifter: boolean): boolean {
  if (withShifter) return fittingShifters(characters, playerCount, pool).length > 0;
  const have = tickedByKind(characters, pool);
  const need = distributionFor(playerCount);
  return othersFit(have, need) && have.minion.filter(m => !isShifter(m)).length >= need.minion;
}

/** The counts the draw goes by, and the shifter whose counts they are (null for the usual counts). */
function needsWithShifter(characters: readonly PoolCharacter[], playerCount: number, pool: readonly string[]): { need: Distribution; shifter: string | null } {
  const base = { need: distributionFor(playerCount), shifter: null };
  if (poolFits(characters, playerCount, pool, false)) return base;
  const have = tickedByKind(characters, pool);
  const counts = (shifter: string, shift: number) => ({ need: distributionFor(playerCount, { outsiderShift: shift }), shifter });
  const fitting = fittingShifters(characters, playerCount, pool)[0];
  if (fitting) return counts(fitting, fittingShift(have, playerCount, fitting)!);
  // A shifter is forced when it is needed to fill the Minions, even if the pool is short.
  const shifters = have.minion.filter(isShifter);
  const forced = shifters.length > 0 && have.minion.length >= base.need.minion
    && have.minion.length - shifters.length < base.need.minion;
  if (!forced) return base;

  // Guide the Storyteller toward the legal counts that need the fewest additional ticks.
  const missing = (outsiderShift: number) => {
    const need = distributionFor(playerCount, { outsiderShift });
    return Math.max(0, need.outsider - have.outsider.length) + Math.max(0, need.townsfolk - have.townsfolk.length);
  };
  const shifter = shifters[0];
  const shift = outsiderShiftsFor([shifter], playerCount).filter(s => s !== 0).sort((a, b) => missing(a) - missing(b))[0];
  return shift === undefined ? base : counts(shifter, shift);
}

/**
 * The counts the draw goes by for this pool, for the checklist to show. A shifter such as the Baron
 * changes them (two more Outsiders, two fewer Townsfolk): its counts apply when the pool fits only
 * with it, or when it is the only way to fill the Minions.
 */
export function poolNeeds(characters: readonly PoolCharacter[], playerCount: number, pool: readonly string[]): Distribution {
  return needsWithShifter(characters, playerCount, pool).need;
}

/**
 * What the pool is short of for this player count, in words for the Storyteller; empty when a legal
 * bag can be drawn from it, with a shifter such as the Baron or without one.
 */
export function poolShortfall(characters: readonly PoolCharacter[], playerCount: number, pool: readonly string[]): string[] {
  if (poolFits(characters, playerCount, pool, false) || poolFits(characters, playerCount, pool, true)) return [];
  const have = tickedByKind(characters, pool);
  const { need, shifter } = needsWithShifter(characters, playerCount, pool);
  const shifterName = shifter && characters.find(c => c.id === shifter)?.name;
  const why = shifterName ? `, as the ${shifterName} will be in play` : '';
  const word: Record<Kind, [string, string]> = {
    townsfolk: ['Townsfolk', 'Townsfolk'], outsider: ['Outsider', 'Outsiders'], minion: ['Minion', 'Minions'], demon: ['Demon', 'Demons'],
  };
  const onlyDemon = characters.filter(c => c.team === 'demon').length === 1;
  const out: string[] = [];
  for (const kind of KINDS) {
    if (have[kind].length >= need[kind]) continue;
    if (kind === 'demon' && need.demon === 1) out.push(onlyDemon ? 'Tick the Demon' : 'Tick a Demon');
    else out.push(`Tick at least ${need[kind]} ${word[kind][need[kind] === 1 ? 0 : 1]}${why} (${have[kind].length} ticked)`);
  }
  return out;
}
