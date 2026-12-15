import { seededPick } from '@/lib/rules/seeded';
import { dayOf } from '../effects';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { ActiveEffect, CharacterModule } from '../types';

export const innkeeper: CharacterModule = {
  id: 'innkeeper',
  /** An Innkeeper made drunk (by their own drink, even) protects nobody. The drunkenness itself stays. */
  effectTraits: { safe: { needsHealthySource: true } },
  /** Two players cannot die tonight, and one of them, the Storyteller's pick, is drunk until dusk. */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    const targets = action.targetSeatIds;
    if (targets.length === 0) return resolution('no_action');
    const made = (seatId: string, effect: 'safe' | 'drunk', endsPhase: string): ActiveEffect =>
      ({ seatId, effect, sourceSeatId: me.seatId, sourceCharacterId: 'innkeeper', needsLiveSource: false, endsPhase });
    return resolution('recorded', {
      effects: [
        ...targets.map(t => made(t, 'safe', `N${state.night}`)),
        made(seededPick(`${state.seed}:${me.seatId}`, targets), 'drunk', dayOf(state.night)),
      ],
      choices: [{ kind: 'pick_drunk', seatIds: [...targets] }],
    });
  },
};
