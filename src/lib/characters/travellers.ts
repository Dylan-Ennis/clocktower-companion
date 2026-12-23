import travellers from '@/data/characters/travellers.json';
import { CUSTOM_SCRIPT_ID } from '@/lib/characters';

/** An official Traveller. The ability is in our own words, and the Storyteller runs it. */
export type TravellerType = { id: string; name: string; scriptId: string; ability: string };

const all: TravellerType[] = travellers;

/** Every official Traveller, with this script's own five first. */
export function travellersFor(scriptId: string, customRoleIds?: readonly string[] | null): TravellerType[] {
  if (scriptId === CUSTOM_SCRIPT_ID) return all.filter(role => customRoleIds?.includes(role.id));
  return [...all.filter(t => t.scriptId === scriptId), ...all.filter(t => t.scriptId !== scriptId)];
}

export function travellerType(id: string): TravellerType | null {
  return all.find(t => t.id === id) ?? null;
}
