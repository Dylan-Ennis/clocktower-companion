import { CUSTOM_SCRIPT_ID, sourceScriptForCharacter } from '@/lib/characters';

const ICON_SCRIPTS = new Set(['trouble-brewing', 'bad-moon-rising', 'sects-and-violets']);
const TRAVELLER_EDITIONS = new Map([
  ['trouble-brewing', 'tb'],
  ['bad-moon-rising', 'bmr'],
  ['sects-and-violets', 'snv'],
]);

/** A role fragment selects a view inside the script's public sprite without a role-specific request. */
export function roleIconUrl(scriptId: string, roleId: string): string | undefined {
  const source = scriptId === CUSTOM_SCRIPT_ID ? sourceScriptForCharacter(roleId)?.id : scriptId;
  if (!source || !ICON_SCRIPTS.has(source)) return undefined;
  return `/role-icons/${source}.svg#${encodeURIComponent(roleId)}`;
}

/** Publisher-hosted neutral artwork for the public character reference. */
export function travellerIconUrl(scriptId: string, roleId: string): string | undefined {
  const edition = TRAVELLER_EDITIONS.get(scriptId);
  if (!edition) return undefined;
  return `https://release.botc.app/resources/characters/${edition}/${encodeURIComponent(roleId)}.webp`;
}
