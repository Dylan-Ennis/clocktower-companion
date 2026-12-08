import { distributionFor, type Distribution } from '@/lib/rules/setup';

/**
 * The Storyteller's pool for "Draw from the bag": the characters they ticked. Pure, and it takes
 * the script's characters as a list, so the setup screen can use it without the character data.
 */
export interface PoolCharacter { id: string; team: string }

type Kind = keyof Distribution;
const KINDS: readonly Kind[] = ['townsfolk', 'outsider', 'minion', 'demon'];

/** The ticked characters of each kind. Names that aren't characters of the script count for nothing. */
export function tickedByKind(characters: readonly PoolCharacter[], pool: readonly string[]): Record<Kind, string[]> {
  const ticked = new Set(pool);
  const of = (kind: Kind) => characters.filter(c => c.team === kind && ticked.has(c.id)).map(c => c.id);
  return { townsfolk: of('townsfolk'), outsider: of('outsider'), minion: of('minion'), demon: of('demon') };
}

/** Whether a legal bag can be drawn from the pool with the Baron in play (or with him left out). */
export function poolFits(characters: readonly PoolCharacter[], playerCount: number, pool: readonly string[], baronInPlay: boolean): boolean {
  const have = tickedByKind(characters, pool);
  const need = distributionFor(playerCount, { baronInPlay });
  const minions = baronInPlay ? have.minion : have.minion.filter(m => m !== 'baron');
  if (baronInPlay && (!have.minion.includes('baron') || need.minion < 1)) return false;
  return have.townsfolk.length >= need.townsfolk && have.outsider.length >= need.outsider
    && minions.length >= need.minion && have.demon.length >= need.demon;
}

/**
 * The counts the draw goes by for this pool, for the checklist to show. The Baron changes them (two
 * more Outsiders, two fewer Townsfolk): his counts apply when the pool fits only with him, or when
 * he is the only way to fill the Minions.
 */
export function poolNeeds(characters: readonly PoolCharacter[], playerCount: number, pool: readonly string[]): Distribution {
  const base = distributionFor(playerCount);
  const withBaron = distributionFor(playerCount, { baronInPlay: true });
  if (poolFits(characters, playerCount, pool, false)) return base;
  if (poolFits(characters, playerCount, pool, true)) return withBaron;
  const minions = tickedByKind(characters, pool).minion;
  const baronForced = minions.includes('baron') && minions.length >= base.minion
    && minions.filter(m => m !== 'baron').length < base.minion;
  return baronForced ? withBaron : base;
}

/**
 * What the pool is short of for this player count, in words for the Storyteller; empty when a legal
 * bag can be drawn from it, with the Baron or without him.
 */
export function poolShortfall(characters: readonly PoolCharacter[], playerCount: number, pool: readonly string[]): string[] {
  if (poolFits(characters, playerCount, pool, false) || poolFits(characters, playerCount, pool, true)) return [];
  const have = tickedByKind(characters, pool);
  const need = poolNeeds(characters, playerCount, pool);
  const why = need.outsider > distributionFor(playerCount).outsider ? ', as the Baron will be in play' : '';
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
