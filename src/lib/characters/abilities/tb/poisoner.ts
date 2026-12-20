import type { CharacterModule } from '../types';

export const poisoner: CharacterModule = {
  id: 'poisoner',
  /** Poisons the chosen player tonight; it ends early if the Poisoner dies or changes character. */
  autoEffect: { effect: 'poisoned', needsLiveSource: true },
  resolveAuto(action) {
    const target = action.targetSeatIds[0];
    if (!target) return [];
    return [{ seatId: target, effect: 'poisoned', sourceSeatId: action.seatId, sourceCharacterId: 'poisoner', needsLiveSource: true }];
  },
};
