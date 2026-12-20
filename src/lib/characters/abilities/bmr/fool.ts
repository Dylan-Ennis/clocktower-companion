import { isHealthy } from '../health';
import type { CharacterModule } from '../types';

export const fool: CharacterModule = {
  id: 'fool',
  /** Survives the first death that would really happen, whatever the cause. The ability is then used up. */
  preventsDeath(death, holder, state) {
    if (death.seatId !== holder.seatId || !isHealthy(holder, state.effects)) return null;
    return state.effects.some(e => e.seatId === holder.seatId && e.effect === 'used') ? null : 'prevented_once';
  },
};
