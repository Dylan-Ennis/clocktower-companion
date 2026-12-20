import { getCharacter } from '@/lib/characters';
import { nameOf, renderDraft } from '@/lib/rules/infoHelpers';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule } from '../types';

export const exorcist: CharacterModule = {
  id: 'exorcist',
  /** Never the same player two nights running. */
  prompt: (base, { lastNight }) => ({ ...base, notSeatIds: lastNight?.targetSeatIds ?? [] }),
  /**
   * The real Demon, if chosen, does nothing new tonight and is told who the Exorcist is. What
   * being exorcised does to the Demon's own step is the engine's rule (`genericStep`).
   */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    const target = state.seats.find(s => s.seatId === action.targetSeatIds[0]);
    if (!target) return resolution('no_action');
    if (getCharacter(target.characterId).team !== 'demon') return resolution('recorded');
    return resolution('recorded', {
      effects: [{
        seatId: target.seatId, effect: 'exorcised', sourceSeatId: me.seatId, sourceCharacterId: 'exorcist', needsLiveSource: false,
        endsPhase: `N${state.night}`,
      }],
      infoFor: [{ seatId: target.seatId, draft: { type: 'players', playerSeatIds: [me.seatId], characterId: 'exorcist' } }],
    });
  },
  stepInfoText: (draft, ctx) => (draft.type === 'players'
    ? `The Exorcist chose you tonight. They are ${nameOf(ctx, draft.playerSeatIds[0])}.` : renderDraft(draft, ctx)),
};
