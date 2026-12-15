import { deathOutcome, deathRedirectAllowed, starpassTo } from '../deaths';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule, PlannedDeath } from '../types';

/** Outcomes the night_outcome type names after a character; any other blocker is plain 'blocked'. */
const NAMED_BLOCKS = new Set(['blocked_by_monk', 'blocked_by_soldier']);

export const imp: CharacterModule = {
  id: 'imp',
  stepBox: 'kill',
  /**
   * Each night the Imp picks a player who dies. Picking themself, they die and a Minion becomes
   * the Imp. The Storyteller confirms or changes the result.
   */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    const target = state.seats.find(s => s.seatId === action.targetSeatIds[0]);
    if (!target || !target.aliveAtDusk) return resolution('recorded');

    const self = target.seatId === me.seatId;
    const death: PlannedDeath = {
      seatId: target.seatId, cause: self ? 'starpass_self_kill' : 'demon_kill', sourceCharacterId: 'imp', sourceSeatId: me.seatId,
    };
    const { lands, blockedBy, extraEffects } = deathOutcome(death, state);
    if (blockedBy !== null) {
      const named = `blocked_by_${blockedBy}`;
      return resolution(NAMED_BLOCKS.has(named) ? named : 'blocked', { effects: extraEffects, blockedBy });
    }
    if (!lands) return resolution('recorded'); // died earlier tonight

    if (self) {
      const next = starpassTo(state, me.seatId);
      return resolution('kill_succeeded', {
        deaths: [death],
        roleChanges: next ? [{ seatId: next, toCharacterId: 'imp', toAlignment: 'evil' }] : [],
        choices: [{ kind: 'new_demon' }],
        roleChangeCause: 'starpass',
      });
    }
    return resolution('kill_succeeded', {
      deaths: [death],
      choices: deathRedirectAllowed(death, state) ? [{ kind: 'death_redirect' }] : [],
    });
  },
};
