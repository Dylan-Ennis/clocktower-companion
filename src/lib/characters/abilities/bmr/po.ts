import { demonAttack } from '../deaths';
import type { CharacterModule } from '../types';

export const po: CharacterModule = {
  id: 'po',
  /**
   * After a night of choosing nobody the Po takes three players, and choosing nobody is no answer
   * then. Nights it did not act (exorcised, or no answer given) don't lose the three.
   */
  prompt: (base, { lastActed }) => (lastActed?.choseNobody
    ? { ...base, count: 3, optional: false, title: 'Choose three players to kill' } : base),
  /** Nobody, or every player it chose (one, or three), one after the other. */
  resolve: demonAttack,
};
