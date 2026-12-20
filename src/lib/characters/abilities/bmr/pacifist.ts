import type { CharacterModule } from '../types';

export const pacifist: CharacterModule = {
  id: 'pacifist',
  onExecution: (executed, holder, healthy) =>
    healthy && holder.alive && executed.alive && executed.alignment === 'good' ? { stChoice: 'survives' } : null,
};
