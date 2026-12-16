import { deathOutcome } from '../deaths';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { ActiveEffect, CharacterModule, PlannedDeath } from '../types';

export const assassin: CharacterModule = {
  id: 'assassin',
  worksDespiteTurn: true,
  prompt: (base, { used }) => (used ? null : base),
  /**
   * Once per game the Assassin kills a player, and nothing can stop it. The one use is spent
   * whenever they choose someone, even if they are poisoned or drunk or the player is already dead.
   */
  resolve(action, state) {
    const { seatId } = action;
    const target = action.targetSeatIds[0];
    if (target === undefined) return resolution('no_action');
    const used: ActiveEffect = { seatId, effect: 'used', sourceSeatId: seatId, sourceCharacterId: 'assassin', needsLiveSource: false, endsPhase: null };
    const me = state.seats.find(s => s.seatId === seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false, effects: [used] });
    const death: PlannedDeath = { seatId: target, cause: 'ability', sourceCharacterId: 'assassin', sourceSeatId: seatId, unstoppable: true };
    return resolution('recorded', { deaths: deathOutcome(death, state).lands ? [death] : [], effects: [used] });
  },
};
