import { abilityDeath } from '../deaths';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule, DayEvents } from '../types';

/** The player this Moonchild picked that day, on learning of their own death (the last one, if it was corrected), or null. */
const pickOf = (seatId: string, today: DayEvents | undefined) =>
  today?.dayAbilities.filter(a => a.seatId === seatId && a.characterId === 'moonchild' && a.result === 'moonchild_pick').at(-1)?.targetSeatId ?? null;

export const moonchild: CharacterModule = {
  id: 'moonchild',
  actsWhenDead: true,
  picksWhenDead: true,
  wakes: ({ seat, today }) => pickOf(seat.seatId, today) !== null,
  /**
   * The player they picked dies tonight if they were good when picked, whatever side they are on by
   * now (wiki, Moonchild and Goon). Whether the Moonchild is poisoned or drunk matters now, not then.
   */
  resolve(action, state) {
    const picked = state.seats.find(s => s.seatId === pickOf(action.seatId, state.today));
    if (!picked) return resolution('no_action');
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    return (picked.alignmentAtDusk ?? picked.alignment) === 'good' ? abilityDeath(picked.seatId, action, state) : resolution('recorded');
  },
};
