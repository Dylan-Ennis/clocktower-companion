import type { CharacterModule } from '../types';

export const scarletwoman: CharacterModule = {
  id: 'scarletwoman',
  /** Takes over as the Demon if it dies with 5 or more alive, while she is alive and healthy. */
  onDemonDeath(holder, aliveBeforeDeath, healthy) {
    // Trouble Brewing's only Demon is the Imp.
    return holder.aliveAtDusk && healthy && aliveBeforeDeath >= 5 ? { becomesCharacterId: 'imp' } : null;
  },
};
