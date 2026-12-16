import { demonAttack } from '../deaths';
import { isHealthy } from '../health';
import type { CharacterModule } from '../types';

export const zombuul: CharacterModule = {
  id: 'zombuul',
  /** Attacks only after a day on which nobody died. Executing someone already dead is no death. */
  wakes: ctx => ctx.today.deaths.length === 0,
  resolve: demonAttack,
  /** The first death, whatever the cause, only seems to happen: the table sees a death and the Zombuul lives on. The next one is real. */
  preventsDeath(death, holder, state) {
    if (death.seatId !== holder.seatId || death.unstoppable || !isHealthy(holder, state.effects)) return null;
    return state.effects.some(e => e.seatId === holder.seatId && e.effect === 'used') ? null : 'appears_dead';
  },
};
