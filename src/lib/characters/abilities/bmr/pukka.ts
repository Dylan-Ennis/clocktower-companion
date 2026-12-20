import { demonKill, killsResolution, landDeaths } from '../deaths';
import { nightAfter } from '../effects';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { ActiveEffect, CharacterModule } from '../types';

export const pukka: CharacterModule = {
  id: 'pukka',
  actsUnanswered: true,
  /** The poison ends with the Pukka, waits while the Pukka is drunk or poisoned, and is over once the Pukka's next step is done. */
  effectTraits: { poisoned: { needsLiveSource: true, needsHealthySource: true, untilNextStep: true } },
  /**
   * Every night one player is poisoned, and the one poisoned the night before dies, still poisoned,
   * or is saved; either way their poison is over. A Pukka who is drunk or poisoned does neither, and
   * last night's poison stays for a later night; so it does if the new poison is what makes the
   * Pukka drunk or poisoned. Poison it gave itself doesn't stop it.
   */
  resolve(action, state) {
    const { seatId } = action;
    const me = state.seats.find(s => s.seatId === seatId);
    if (!me) return resolution('no_action');
    const poison = (target: string): ActiveEffect => ({
      seatId: target, effect: 'poisoned', sourceSeatId: seatId, sourceCharacterId: 'pukka', needsLiveSource: true, needsHealthySource: true,
      endsPhase: nightAfter(`N${state.night}`, 1),
    });
    const isMine = (e: ActiveEffect) => e.effect === 'poisoned' && e.sourceSeatId === seatId && e.sourceCharacterId === 'pukka';
    const victims = state.effects.filter(isMine).map(e => e.seatId).filter(v => state.seats.some(s => s.seatId === v && s.alive));
    const ownPoison = (e: ActiveEffect) => isMine(e) && e.seatId === seatId;
    if (!isHealthy(me, state.effects.filter(e => !ownPoison(e)))) {
      return resolution('poisoned_no_effect', { abilityWorked: false, effects: victims.map(poison) });
    }
    const poisoned = action.targetSeatIds.filter(target => !state.poisonClearedSeatIds?.has(target)).map(poison);
    if (victims.length === 0 && poisoned.length === 0) return resolution('no_action');
    // The new poison comes first, then the death (wiki). The Pukka's poison on itself stops neither.
    const others = [...state.effects, ...poisoned].filter(e => !ownPoison(e));
    const landed = landDeaths(victims.map(v => demonKill(v, seatId, 'pukka')), { ...state, effects: others });
    const kills = killsResolution(landed);
    // Not killed, because the Pukka is now drunk or poisoned itself: their poison waits too.
    const dead = landed.deaths.some(d => d.seatId === seatId);
    const waiting = dead ? [] : landed.survivors.filter(s => s.savedBy === null && !action.targetSeatIds.includes(s.seatId));
    return { ...kills, effects: [...poisoned, ...waiting.map(s => poison(s.seatId)), ...kills.effects] };
  },
};
