import type { CharacterModule } from '../types';

export const spy: CharacterModule = {
  id: 'spy',
  registersAs: { teams: ['townsfolk', 'outsider'], alignment: 'good' },
};
