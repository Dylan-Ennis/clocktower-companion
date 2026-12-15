import type { CharacterModule } from '../types';

/** The kills come in a later task. */
export const po: CharacterModule = {
  id: 'po',
  /** After a night of choosing nobody the Po takes three players, and choosing nobody is no answer then. */
  prompt: (base, { lastNight }) => (lastNight?.choseNobody
    ? { ...base, count: 3, optional: false, title: 'Choose three players to kill' } : base),
};
