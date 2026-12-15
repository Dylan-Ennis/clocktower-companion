import { dayOf } from '../effects';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule } from '../types';

export const sailor: CharacterModule = {
  id: 'sailor',
  /**
   * The Sailor drinks with a player, and one of the two is drunk until dusk. The chosen player is
   * suggested; the Storyteller may say the Sailor. A Sailor who picks themself is the drunk one.
   */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    const target = action.targetSeatIds[0];
    if (target === undefined) return resolution('no_action');
    return resolution('recorded', {
      effects: [{
        seatId: target, effect: 'drunk', sourceSeatId: me.seatId, sourceCharacterId: 'sailor', needsLiveSource: false, endsPhase: dayOf(state.night),
      }],
      choices: target === me.seatId ? [] : [{ kind: 'pick_drunk', seatIds: [target, me.seatId] }],
    });
  },
};
