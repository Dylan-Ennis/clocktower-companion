import { getCharacter } from '@/lib/characters';
import { dayOf } from '../effects';
import type { CharacterModule } from '../types';

export const mastermind: CharacterModule = {
  id: 'mastermind',
  extendsGame: true,
  onExecution(executed, holder, healthy, dies, phase, seats = []) {
    if (!healthy || !holder.alive || !dies || getCharacter(executed.characterId).team !== 'demon') return null;
    if (seats.some(s => s.alive && s.seatId !== executed.seatId && getCharacter(s.characterId).team === 'demon')) return null;
    return {
      extraDay: true,
      effects: [{
        seatId: holder.seatId, effect: 'used', sourceSeatId: holder.seatId, sourceCharacterId: holder.characterId,
        endsPhase: dayOf(Number(phase.slice(1)) + 1), needsLiveSource: false,
      }],
    };
  },
};
