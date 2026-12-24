import { charactersForScript } from '@/lib/characters';
import type { CharacterModule } from '../types';
import { snakecharmer } from './snakecharmer';

const SCRIPT = 'sects-and-violets';

const rules: Partial<Record<string, Omit<CharacterModule, 'id'>>> = {
  snakecharmer,
  philosopher: { promptGoodCharacter: true },
  cerenovus: { promptGoodCharacter: true },
  witch: { wakes: ({ livingAtDusk }) => livingAtDusk === undefined || livingAtDusk > 3 },
  fanggu: { outsiderShifts: [1] },
  vigormortis: { outsiderShifts: [-1], capsOutsiderReduction: true },
};

export const sectsAndVioletsModules: CharacterModule[] = charactersForScript(SCRIPT)
  .map(({ id }) => ({ id, ...rules[id] }));
