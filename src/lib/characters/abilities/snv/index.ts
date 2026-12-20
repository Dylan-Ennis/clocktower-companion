import { charactersForScript } from '@/lib/characters';
import type { CharacterModule } from '../types';

const SCRIPT = 'sects-and-violets';

const rules: Partial<Record<string, Omit<CharacterModule, 'id'>>> = {
  philosopher: { promptGoodCharacter: true },
  cerenovus: { promptGoodCharacter: true },
  fanggu: { outsiderShifts: [1] },
  vigormortis: { outsiderShifts: [-1], capsOutsiderReduction: true },
};

export const sectsAndVioletsModules: CharacterModule[] = charactersForScript(SCRIPT)
  .map(({ id }) => ({ id, ...rules[id] }));
