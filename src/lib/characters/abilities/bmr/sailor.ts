import { getCharacter } from '@/lib/characters';
import { dayOf } from '../effects';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule } from '../types';

export const sailor: CharacterModule = {
  id: 'sailor',
  effectTraits: { drunk: { needsLiveSource: true, needsHealthySource: true } },
  /** A sober Sailor cannot die, whatever the cause. */
  preventsDeath: (death, holder, state) => (death.seatId === holder.seatId && isHealthy(holder, state.effects) ? 'prevented' : null),
  /**
   * The Sailor drinks with a player, and one of the two is drunk until dusk. A chosen Townsfolk is
   * suggested, and the Sailor when they chose anyone else; the Storyteller may say the other. A
   * Sailor who picks themself is the drunk one.
   */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    const target = action.targetSeatIds[0];
    if (target === undefined) return resolution('no_action');
    const chosen = state.seats.find(s => s.seatId === target);
    const drinks = chosen && getCharacter(chosen.characterId).team === 'townsfolk' ? target : me.seatId;
    return resolution('recorded', {
      effects: [{
        seatId: drinks, effect: 'drunk', sourceSeatId: me.seatId, sourceCharacterId: 'sailor', needsLiveSource: true, endsPhase: dayOf(state.night),
      }],
      choices: target === me.seatId ? [] : [{ kind: 'pick_drunk', seatIds: [target, me.seatId] }],
    });
  },
};
