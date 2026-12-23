import { distributionFor, OFFICIAL_MIN_PLAYERS, outsiderShiftsFor, shiftsOf, type Distribution } from '@/lib/rules/setup';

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

/** A character whose ability changes the number of Outsiders. */
export function isShifter(characterId: string): boolean {
  return shiftsOf(characterId).some(s => s !== 0);
}

interface BagOption {
  demon: string | null;
  shiftingMinions: string[];
  outsiderShift: number;
  need: Distribution;
  missing: Distribution;
}

/** The counts and shortages for the available Demon and Outsider-shifting Minion combinations. */
function bagOptions(have: Record<Kind, string[]>, playerCount: number): BagOption[] {
  const base = distributionFor(playerCount);
  const demons = have.demon.length ? have.demon : [null];
  const shifterGroups: string[][] = [[]];
  for (const shifter of have.minion.filter(isShifter)) {
    shifterGroups.push(...shifterGroups.filter(group => group.length < base.minion).map(group => [...group, shifter]));
  }
  const otherMinions = have.minion.filter(id => !isShifter(id)).length;
  const options = demons.flatMap(demon => shifterGroups.flatMap(shiftingMinions => {
    const picked = demon ? [...shiftingMinions, demon] : shiftingMinions;
    const shifts = playerCount < OFFICIAL_MIN_PLAYERS ? [0] : outsiderShiftsFor(picked, playerCount);
    return shifts.map(outsiderShift => {
      const need = distributionFor(playerCount, { outsiderShift });
      return {
        demon, shiftingMinions, outsiderShift, need,
        missing: {
          townsfolk: Math.max(0, need.townsfolk - have.townsfolk.length),
          outsider: Math.max(0, need.outsider - have.outsider.length),
          minion: Math.max(0, need.minion - otherMinions - shiftingMinions.length),
          demon: Number(demon === null),
        },
      };
    });
  }));
  return options;
}

const missingCount = (option: BagOption) => KINDS.reduce((sum, team) => sum + option.missing[team], 0);

export function fittingBags(have: Record<Kind, string[]>, playerCount: number): BagOption[] {
  return bagOptions(have, playerCount).filter(option => missingCount(option) === 0);
}

/** Prefer counts the pool can fill. For a short pool, prefer the usual counts unless its evil team needs a shift. */
function poolOption(have: Record<Kind, string[]>, playerCount: number): BagOption {
  const options = bagOptions(have, playerCount);
  const fits = options.filter(option => missingCount(option) === 0);
  return fits.find(option => option.outsiderShift === 0) ?? fits[0]
    ?? options.sort((a, b) => a.missing.minion - b.missing.minion
      || Number(a.outsiderShift !== 0) - Number(b.outsiderShift !== 0)
      || missingCount(a) - missingCount(b))[0];
}

/**
 * The counts the draw goes by for this pool, for the checklist to show. A shifter such as the Baron
 * changes them (two more Outsiders, two fewer Townsfolk): its counts apply when the pool fits only
 * with it, or when it is the only way to fill the Minions.
 */
export function poolNeeds(characters: readonly PoolCharacter[], playerCount: number, pool: readonly string[]): Distribution {
  return poolOption(tickedByKind(characters, pool), playerCount).need;
}

/**
 * What the pool is short of for this player count, in words for the Storyteller; empty when a legal
 * bag can be drawn from it, with a shifter such as the Baron or without one.
 */
export function poolShortfall(characters: readonly PoolCharacter[], playerCount: number, pool: readonly string[]): string[] {
  const have = tickedByKind(characters, pool);
  const { need, missing, shiftingMinions, demon, outsiderShift } = poolOption(have, playerCount);
  const shifters = outsiderShift ? [...shiftingMinions, ...(demon && isShifter(demon) ? [demon] : [])] : [];
  const names = shifters.flatMap(id => characters.find(c => c.id === id)?.name ?? []);
  const why = names.length ? `, as ${names.map(name => `the ${name}`).join(' and ')} will be in play` : '';
  const word: Record<Kind, [string, string]> = {
    townsfolk: ['Townsfolk', 'Townsfolk'], outsider: ['Outsider', 'Outsiders'], minion: ['Minion', 'Minions'], demon: ['Demon', 'Demons'],
  };
  const onlyDemon = characters.filter(c => c.team === 'demon').length === 1;
  const out: string[] = [];
  for (const kind of KINDS) {
    if (missing[kind] === 0) continue;
    if (kind === 'demon' && need.demon === 1) out.push(onlyDemon ? 'Tick the Demon' : 'Tick a Demon');
    else out.push(`Tick at least ${need[kind]} ${word[kind][need[kind] === 1 ? 0 : 1]}${why} (${need[kind] - missing[kind]} ticked)`);
  }
  return out;
}
