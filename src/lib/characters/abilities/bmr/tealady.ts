import { nearestLiving } from '@/lib/rules/infoHelpers';
import { appearsDead } from '../effects';
import { isHealthy } from '../health';
import type { CharacterModule } from '../types';

export const tealady: CharacterModule = {
  id: 'tealady',
  /** While the living players on both sides of her are good, neither of them can die. One who looks dead is skipped like the dead (wiki, Zombuul). */
  preventsDeath(death, holder, state) {
    if (!holder.alive || !isHealthy(holder, state.effects)) return null;
    const circle = [...state.seats].sort((a, b) => a.seatNumber - b.seatNumber);
    const beside = nearestLiving(circle, holder.seatId, s => s.alive && !appearsDead(s.seatId, state.effects));
    return beside.some(s => s.seatId === death.seatId) && beside.every(s => s.alignment === 'good') ? 'prevented' : null;
  },
};
