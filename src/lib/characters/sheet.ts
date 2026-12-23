import { charactersForScript, type Character } from '@/lib/characters';

/**
 * The script sheet players can open on their phone: every character on the script (never just the
 * ones in play), grouped by team, with the ability in our own words and when it wakes.
 */
export type SheetTeam = 'townsfolk' | 'outsider' | 'minion' | 'demon';
export interface SheetRow { id: string; name: string; ability: string; wakes: string | null }
export interface SheetGroup { team: SheetTeam; label: string; characters: SheetRow[] }

const GROUPS: { team: SheetTeam; label: string }[] = [
  { team: 'townsfolk', label: 'Townsfolk' },
  { team: 'outsider', label: 'Outsiders' },
  { team: 'minion', label: 'Minions' },
  { team: 'demon', label: 'Demon' },
];

/** When a character wakes on its own; null if it never does (or only when something happens to it). */
function wakes(c: Character): string | null {
  if (c.wake === 'triggered' || c.actionType === 'receive_only') return null;
  const first = c.firstNightOrder !== null;
  const others = c.otherNightOrder !== null;
  if (first && others) return 'First night and each night';
  if (first) return 'First night';
  if (others) return 'Each night after the first';
  return null;
}

export function scriptSheet(scriptId: string, customRoleIds?: readonly string[] | null): SheetGroup[] {
  const all = charactersForScript(scriptId, customRoleIds);
  return GROUPS.map(g => ({
    ...g,
    characters: all.filter(c => c.team === g.team).map(c => ({ id: c.id, name: c.name, ability: c.abilityText, wakes: wakes(c) })),
  }));
}
