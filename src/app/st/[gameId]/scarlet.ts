import { storytellerPoison } from '@/lib/characters/abilities/effects';
import { scarletWomanTakes, type DaySeat } from '@/lib/rules/day';
import type { StView } from './types';

/** The seats as the day's rules see them (who is alive, who is poisoned or drunk today). */
export function daySeatsOf(view: StView): DaySeat[] {
  const impaired = view.day?.impairedSeatIds ?? [];
  // The server has already worked out which effects count, so here each one simply holds, like the Storyteller's own poison.
  const effects = impaired.map(storytellerPoison);
  return view.seats.map(s => ({
    seatId: s.id, seatNumber: s.seatNumber, characterId: s.currentCharacterId ?? 'chef', alive: s.isAlive,
    impaired: impaired.includes(s.id), effects,
  }));
}

/**
 * The Scarlet Woman's seat if she would take over from this Demon dying now, by day. Null when the
 * seat is not the Demon, when she wouldn't take over, and at night.
 */
export function swFor(view: StView, seatId: string): string | null {
  if (!view.day) return null;
  const characterId = view.seats.find(s => s.id === seatId)?.currentCharacterId ?? null;
  const team = view.characters.find(c => c.id === characterId)?.team;
  return team === 'demon' ? scarletWomanTakes(daySeatsOf(view), seatId, view.seats.filter(s => s.isAlive).length) : null;
}
