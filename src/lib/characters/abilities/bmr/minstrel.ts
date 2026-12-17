import { getCharacter } from '@/lib/characters';
import { dayOf } from '../effects';
import type { CharacterModule } from '../types';

const needs = { needsLiveSource: true, needsHealthySource: true };

export const minstrel: CharacterModule = {
  id: 'minstrel',
  effectTraits: { drunk: needs },
  onExecution(executed, holder, healthy, dies, phase, seats = []) {
    if (!healthy || !holder.alive || !dies || getCharacter(executed.characterId).team !== 'minion') return null;
    const endsPhase = dayOf(Number(phase.slice(1)) + 1);
    return {
      effects: seats.filter(s => s.seatId !== holder.seatId && getCharacter(s.characterId).team !== 'traveller')
        .map(s => ({
          seatId: s.seatId, effect: 'drunk', sourceSeatId: holder.seatId, sourceCharacterId: holder.characterId, endsPhase, ...needs,
        })),
    };
  },
};
