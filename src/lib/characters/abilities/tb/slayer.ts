import { getCharacter } from '@/lib/characters';
import { mayRegisterAs } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

export const slayer: CharacterModule = {
  id: 'slayer',
  /** Once per game, by day, shoots a player in public: the Demon dies, if the ability works. */
  dayShot(_shooter, target, healthy, used) {
    const works = healthy && !used;
    return {
      hit: works && getCharacter(target.characterId).team === 'demon',
      registrationPossible: works && mayRegisterAs(target.characterId, 'demon'),
    };
  },
};
