import { deathOutcome } from '../deaths';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule, PlannedDeath } from '../types';

export const gambler: CharacterModule = {
  id: 'gambler',
  /** Guesses a player's real character, and dies if the guess is wrong. What stops other deaths stops this one. */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    const target = state.seats.find(s => s.seatId === action.targetSeatIds[0]);
    if (!target || !action.targetCharacterId) return resolution('no_action');
    if (target.characterId === action.targetCharacterId) return resolution('recorded');
    const death: PlannedDeath = { seatId: me.seatId, cause: 'ability', sourceCharacterId: 'gambler', sourceSeatId: me.seatId };
    const { lands, blockedBy, extraEffects } = deathOutcome(death, state);
    if (lands) return resolution('recorded', { deaths: [death] });
    return resolution(blockedBy ? 'blocked' : 'recorded', { effects: extraEffects, blockedBy: blockedBy ?? undefined });
  },
};
