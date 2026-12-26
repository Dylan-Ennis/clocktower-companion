import { getCharacter } from '@/lib/characters';
import { mayRegisterAs } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

export const slayer: CharacterModule = {
  id: 'slayer',
  /** Once per game, by day, shoots a player in public: the Demon dies, if the ability works. */
  dayShot(shooter, target, healthy, used) {
    const works = shooter.alive && target.alive && healthy && !used;
    return {
      hit: works && getCharacter(target.characterId).team === 'demon',
      registrationPossible: works && mayRegisterAs(target.characterId, 'demon'),
    };
  },
};
