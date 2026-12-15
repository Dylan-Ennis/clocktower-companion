import { dayOf } from '../effects';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule } from '../types';

export const devilsadvocate: CharacterModule = {
  id: 'devilsadvocate',
  /** Never the same player two nights running. */
  prompt: (base, { lastNight }) => ({ ...base, notSeatIds: lastNight?.targetSeatIds ?? [] }),
  effectTraits: { protected: { needsLiveSource: true, needsHealthySource: true } },
  blocksDeath: (effect, death) => effect.effect === 'protected' && death.cause === 'execution',
  /** The chosen player survives if they are executed the next day. */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    const target = action.targetSeatIds[0];
    if (target === undefined) return resolution('no_action');
    return resolution('recorded', {
      effects: [{
        seatId: target, effect: 'protected', sourceSeatId: me.seatId, sourceCharacterId: 'devilsadvocate', needsLiveSource: true,
        endsPhase: dayOf(state.night),
      }],
    });
  },
};
