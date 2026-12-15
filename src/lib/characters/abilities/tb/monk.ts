import { isDemonDeath } from '../deaths';
import type { CharacterModule } from '../types';

export const monk: CharacterModule = {
  id: 'monk',
  /** Protects the chosen player from the Demon tonight, even the Demon from its own kill. */
  autoEffect: { effect: 'protected', needsLiveSource: false },
  resolveAuto(action) {
    const target = action.targetSeatIds[0];
    if (target === undefined) return [];
    return [{ seatId: target, effect: 'protected', sourceSeatId: action.seatId, sourceCharacterId: 'monk', needsLiveSource: false }];
  },
  blocksDeath: (effect, death) => effect.effect === 'protected' && isDemonDeath(death),
};
