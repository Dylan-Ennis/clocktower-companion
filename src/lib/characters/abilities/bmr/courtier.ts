import { dayOf } from '../effects';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { ActiveEffect, CharacterModule } from '../types';

export const courtier: CharacterModule = {
  id: 'courtier',
  effectTraits: { drunk: { needsLiveSource: true, needsHealthySource: true } },
  prompt: (base, { used }) => (used ? null : base),
  /**
   * Once per game the Courtier names a character, and whoever really holds it is drunk for three
   * nights and three days. The use is spent whenever they name one, even if nobody holds it or the
   * Courtier is poisoned or drunk.
   */
  resolve(action, state) {
    const { seatId, targetCharacterId } = action;
    if (!targetCharacterId) return resolution('no_action');
    const made = (on: string, effect: 'drunk' | 'used', endsPhase: string | null): ActiveEffect =>
      ({ seatId: on, effect, sourceSeatId: seatId, sourceCharacterId: 'courtier', needsLiveSource: effect === 'drunk', endsPhase });
    const used = made(seatId, 'used', null);
    const me = state.seats.find(s => s.seatId === seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false, effects: [used] });
    const holder = state.seats.find(s => s.characterId === targetCharacterId);
    return resolution('recorded', { effects: [...(holder ? [made(holder.seatId, 'drunk', dayOf(state.night + 2))] : []), used] });
  },
};
