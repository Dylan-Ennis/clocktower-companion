import { isHealthy } from '../health';
import type { CharacterModule } from '../types';

export const mayor: CharacterModule = {
  id: 'mayor',
  finalThreeWin: true,
  /** If the Demon picks a working Mayor, the Storyteller may make someone else die instead. */
  preventsDeath(death, holder, state) {
    if (death.seatId !== holder.seatId || death.cause !== 'demon_kill') return null;
    return isHealthy(holder, state.effects) ? 'redirect_allowed' : null;
  },
};
