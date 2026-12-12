import { isHealthy } from '../health';
import type { CharacterModule } from '../types';

export const soldier: CharacterModule = {
  id: 'soldier',
  /** Safe from the Demon while their ability works. */
  preventsDeath(death, holder, state) {
    if (death.seatId !== holder.seatId || death.cause !== 'demon_kill') return null;
    return isHealthy(holder, state.effects) ? 'prevented' : null;
  },
};
