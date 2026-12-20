import { seededPick } from '@/lib/rules/seeded';
import { dayOf } from '../effects';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { ActiveEffect, CharacterModule } from '../types';

export const innkeeper: CharacterModule = {
  id: 'innkeeper',
  /** An Innkeeper who is drunk (by their own drink, even) protects nobody, nor does a dead one; the player they made drunk is sober again. */
  effectTraits: { safe: { needsLiveSource: true, needsHealthySource: true }, drunk: { needsLiveSource: true, needsHealthySource: true } },
  /** Nothing kills a safe player that night. An execution is the day's business. */
  blocksDeath: (effect, death) => effect.effect === 'safe' && death.cause !== 'execution',
  /** Two players cannot die tonight, and one of them, the Storyteller's pick, is drunk until dusk. */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    const targets = action.targetSeatIds;
    if (targets.length === 0) return resolution('no_action');
    const made = (seatId: string, effect: 'safe' | 'drunk', endsPhase: string): ActiveEffect =>
      ({ seatId, effect, sourceSeatId: me.seatId, sourceCharacterId: 'innkeeper', needsLiveSource: true, endsPhase });
    return resolution('recorded', {
      effects: [
        ...targets.map(t => made(t, 'safe', `N${state.night}`)),
        made(seededPick(`${state.seed}:${me.seatId}`, targets), 'drunk', dayOf(state.night)),
      ],
      choices: [{ kind: 'pick_drunk', seatIds: [...targets] }],
    });
  },
};
