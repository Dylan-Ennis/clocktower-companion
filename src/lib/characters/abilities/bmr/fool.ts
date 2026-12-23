import { isHealthy } from '../health';
import type { CharacterModule } from '../types';

export const fool: CharacterModule = {
  id: 'fool',
  /** Survives the first death that would really happen, whatever the cause. The ability is then used up. */
  preventsDeath(death, holder, state) {
    if (death.seatId !== holder.seatId || !isHealthy(holder, state.effects)) return null;
    const uses = state.effects.filter(e => e.seatId === holder.seatId && e.effect === 'used');
    if (!holder.repeatAbility) return uses.length ? null : 'prevented_once';
    const today = uses.filter(e => Number(e.usedInPhase?.slice(1)) === state.night).length;
    const limit = uses.length > today ? 1 : 2;
    return today < limit ? 'prevented_once' : null;
  },
};
