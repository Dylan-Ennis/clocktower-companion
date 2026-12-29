import { whenItWorks, who } from '../explain';
import type { CharacterModule } from '../types';

export const butler: CharacterModule = {
  id: 'butler',
  explain: whenItWorks((target, x) => [`${who(target)} is the master: tomorrow ${who(x.me.seatId)} may only vote if ${who(target)} votes.`]),
  /** The chosen player is the Butler's master until tomorrow night. */
  autoEffect: { effect: 'master', needsLiveSource: false },
  resolveAuto(action) {
    const target = action.targetSeatIds[0];
    if (target === undefined) return [];
    return [{ seatId: target, effect: 'master', sourceSeatId: action.seatId, sourceCharacterId: 'butler', needsLiveSource: false }];
  },
};
