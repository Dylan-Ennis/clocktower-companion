import { beforeTurn, demonAttack } from '../deaths';
import { isHealthy, reviveSeat } from '../health';
import type { CharacterModule } from '../types';

export const shabaloth: CharacterModule = {
  id: 'shabaloth',
  /**
   * Kills the two players it chose, in that order. The Storyteller may first bring back one player it
   * chose last night who is dead now, even if it was exorcised tonight. One it chose again tonight is
   * left out: they would only die again.
   */
  resolve(action, state) {
    const result = demonAttack(action, state);
    const me = state.seats.find(s => s.seatId === action.seatId);
    // Bringing someone back comes before the new choice, so a Goon among those doesn't stop it.
    if (!me || !isHealthy(me, beforeTurn(state).effects)) return result;
    const chosen = state.lastNight?.find(c => c.seatId === me.seatId && c.actingAs === action.actingAs)?.targetSeatIds ?? [];
    const seatIds = chosen.filter(id => !action.targetSeatIds.includes(id) && state.seats.some(s => s.seatId === id && !s.alive));
    if (!seatIds.length) return result;
    return {
      ...result,
      choices: [{ kind: 'may_revive', seatIds, atMost: 1 }],
      revivalResults: Object.fromEntries(seatIds.map(seatId => [seatId, {
        ...demonAttack(action, reviveSeat(state, seatId)), revivals: [{ seatId }],
      }])),
    };
  },
};
