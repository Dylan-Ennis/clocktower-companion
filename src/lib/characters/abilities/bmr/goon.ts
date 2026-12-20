import { dayOf } from '../effects';
import { isHealthy } from '../health';
import type { CharacterModule } from '../types';

export const goon: CharacterModule = {
  id: 'goon',
  effectTraits: { drunk: { needsLiveSource: true, needsHealthySource: true } },
  /** The first player to choose the Goon each night is drunk until dusk, and the Goon joins their side. */
  onTargeted(holder, actor, state) {
    if (!holder.alive || !isHealthy(holder, state.effects)) return null;
    return {
      effects: [{
        seatId: actor.seatId, effect: 'drunk', sourceSeatId: holder.seatId, sourceCharacterId: 'goon', needsLiveSource: true, needsHealthySource: true,
        endsPhase: dayOf(state.night),
      }],
      roleChanges: holder.alignment === actor.alignment ? []
        : [{ seatId: holder.seatId, toCharacterId: holder.characterId, toAlignment: actor.alignment, alignmentOnly: true }],
    };
  },
};
