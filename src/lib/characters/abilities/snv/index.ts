import { charactersForScript } from '@/lib/characters';
import { demonAttack } from '../deaths';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule } from '../types';
import { eviltwin } from './eviltwin';
import { explanations, nearestTownsfolk } from './explain';
import { fanggu } from './fanggu';
import { snakecharmer } from './snakecharmer';

const SCRIPT = 'sects-and-violets';

const rules: Partial<Record<string, Omit<CharacterModule, 'id'>>> = {
  eviltwin,
  fanggu,
  snakecharmer,
  philosopher: {
    promptGoodCharacter: true,
    borrowsAbility: true,
    // A borrowed charm can leave the former Demon as a poisoned Philosopher.
    effectTraits: { poisoned: { permanent: true, needsLiveSource: true } },
    resolve(action, state) {
      const holder = state.seats.find(s => s.seatId === action.seatId);
      if (!holder || !isHealthy(holder, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
      return resolution('recorded');
    },
    ongoingEffects(holder, seats) {
      if (!holder.abilityCharacterId) return [];
      return seats.filter(s => s.seatId !== holder.seatId && s.characterId === holder.abilityCharacterId)
        .map(s => ({
          seatId: s.seatId, effect: 'drunk', sourceSeatId: holder.seatId, sourceCharacterId: holder.characterId,
          needsLiveSource: true, needsHealthySource: true,
        }));
    },
  },
  sage: { demonDeathReading: true },
  sweetheart: { drunkOnDeath: 'drunk' },
  cerenovus: { promptGoodCharacter: true, dayChoice: 'claim' },
  witch: { dayChoice: 'curse', wakes: ({ livingAtDusk }) => livingAtDusk === undefined || livingAtDusk > 3 },
  pithag: { changesCharacter: true },
  vortox: { needsDailyExecution: true, falsifiesTownsfolk: true, resolve: demonAttack },
  vigormortis: { outsiderShifts: [-1], capsOutsiderReduction: true, retainsKilledMinions: nearestTownsfolk, resolve: demonAttack },
  nodashii: {
    resolve: demonAttack,
    ongoingEffects(holder, seats) {
      return nearestTownsfolk(seats, holder.seatId)
        .map(seatId => ({
          seatId, effect: 'poisoned', sourceSeatId: holder.seatId, sourceCharacterId: holder.characterId,
          needsLiveSource: true, needsHealthySource: true,
        }));
    },
  },
};

export const sectsAndVioletsModules: CharacterModule[] = charactersForScript(SCRIPT)
  .map(({ id }) => ({ id, explain: explanations[id], ...rules[id] }));
