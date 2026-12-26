import { getCharacter } from '@/lib/characters';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule } from '../types';

export const snakecharmer: CharacterModule = {
  id: 'snakecharmer',
  swapsWithDemon: true,
  effectTraits: { poisoned: { permanent: true, needsLiveSource: true } },
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    const target = state.seats.find(s => s.seatId === action.targetSeatIds[0]);
    if (!target?.alive || getCharacter(target.characterId).team !== 'demon') return resolution('recorded');

    // The poison belongs to the new Snake Charmer and follows that character for the rest of their life.
    return resolution('recorded', {
      roleChanges: [
        { seatId: me.seatId, toCharacterId: target.characterId, toAlignment: target.alignment },
        { seatId: target.seatId, toCharacterId: me.characterId, toAlignment: me.alignment },
      ],
      effects: [{
        seatId: target.seatId, effect: 'poisoned', sourceSeatId: target.seatId, sourceCharacterId: me.characterId, needsLiveSource: true,
      }],
    });
  },
};
