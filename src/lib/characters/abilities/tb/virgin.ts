import { getCharacter } from '@/lib/characters';
import { mayRegisterAs } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

export const virgin: CharacterModule = {
  id: 'virgin',
  /** The first time they are nominated, a Townsfolk nominator is executed at once, if the ability works. */
  onNominated(_holder, nominator, healthy, nominatedBefore) {
    if (!healthy || nominatedBefore) return null;
    return {
      nominatorExecuted: getCharacter(nominator.characterId).team === 'townsfolk',
      registrationPossible: mayRegisterAs(nominator.characterId, 'townsfolk'),
    };
  },
};
