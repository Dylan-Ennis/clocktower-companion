import { getCharacter } from '@/lib/characters';
import { appearsDead } from '../effects';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { ActiveEffect, CharacterModule } from '../types';

export const professor: CharacterModule = {
  id: 'professor',
  prompt: (base, { used }) => (used ? null : base),
  /**
   * Once per game the Professor chooses a dead player, who comes back if they are a Townsfolk. The
   * use is spent whoever they chose, even if the Professor is poisoned or drunk. Someone who came
   * back earlier tonight is not dead, so choosing them was no use of it: they may choose again.
   * One who only looks dead is a dead player for this choice: it is spent, or being asked again would give them away.
   */
  resolve(action, state) {
    const { seatId } = action;
    const target = state.seats.find(s => s.seatId === action.targetSeatIds[0]);
    if (!target || (target.alive && !appearsDead(target.seatId, state.effects))) return resolution('no_action');
    const used: ActiveEffect = { seatId, effect: 'used', sourceSeatId: seatId, sourceCharacterId: 'professor', needsLiveSource: false, endsPhase: null };
    const me = state.seats.find(s => s.seatId === seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false, effects: [used] });
    const comesBack = !target.alive && getCharacter(target.characterId).team === 'townsfolk';
    return resolution('recorded', { revivals: comesBack ? [{ seatId: target.seatId }] : [], effects: [used] });
  },
};
