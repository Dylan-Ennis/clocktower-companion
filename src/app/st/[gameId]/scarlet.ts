import { storytellerPoison } from '@/lib/characters/abilities/effects';
import { scarletWomanTakes, type DaySeat } from '@/lib/rules/day';
import type { StView } from './types';

/** The seats as the day's rules see them (who is alive, who is poisoned or drunk today). */
export function daySeatsOf(view: StView): DaySeat[] {
  const impaired = view.day?.impairedSeatIds ?? [];
  // The server has already worked out which effects count, so here each one simply holds, like the Storyteller's own poison.
  const effects = impaired.map(storytellerPoison);
  return view.seats.flatMap(s => s.currentCharacterId ? [{
    seatId: s.id, seatNumber: s.seatNumber, characterId: s.currentCharacterId, alive: s.isAlive,
    abilityCharacterId: s.abilityCharacterId, regainedAbility: s.regainedAbility,
    impaired: impaired.includes(s.id), effects,
  }] : []);
}

export function characterForSeat(view: StView, seatId: string) {
  const characterId = view.seats.find(s => s.id === seatId)?.currentCharacterId;
  return view.characters.find(c => c.id === characterId);
}

export function takeoverLabel(view: StView, successorSeatId: string, demonSeatId: string): string {
  const player = view.seats.find(s => s.id === successorSeatId)?.displayName ?? '—';
  const successor = characterForSeat(view, successorSeatId)?.name ?? 'successor';
  const demon = characterForSeat(view, demonSeatId)?.name ?? 'Demon';
  return `The ${successor} (${player}) becomes the ${demon}`;
}

/**
 * The Scarlet Woman's seat if she would take over from this Demon dying now, by day. Null when the
 * seat is not the Demon, when she wouldn't take over, and at night.
 */
export function swFor(view: StView, seatId: string): string | null {
  if (!view.day) return null;
  const team = characterForSeat(view, seatId)?.team;
  return team === 'demon' ? scarletWomanTakes(daySeatsOf(view), seatId, view.seats.filter(s => s.isAlive).length) : null;
}
