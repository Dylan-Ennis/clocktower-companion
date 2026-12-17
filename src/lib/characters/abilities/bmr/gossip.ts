import { deathOutcome } from '../deaths';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule, PlannedDeath } from '../types';

export const gossip: CharacterModule = {
  id: 'gossip',
  dayStatement: true,
  wakes: ({ seat, today }) => today.dayAbilities.some(a => a.seatId === seat.seatId && a.characterId === 'gossip' && a.result === 'gossip_true'),
  /**
   * After a true statement by day someone dies, and the Storyteller says who, so nobody is filled
   * in. Only players this death would really kill are listed: one an ability keeps alive would
   * waste it. Whether the Gossip is poisoned or drunk matters now, not when they spoke.
   */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('recorded', { abilityWorked: false });
    const victims = state.seats.flatMap(({ seatId }) => {
      const death: PlannedDeath = { seatId, cause: 'ability', sourceCharacterId: 'gossip', sourceSeatId: me.seatId };
      const { lands, extraEffects } = deathOutcome(death, state);
      return lands ? [{ death, effects: extraEffects }] : [];
    });
    return resolution('recorded', { choices: victims.length ? [{ kind: 'pick_victim', victims }] : [] });
  },
};
