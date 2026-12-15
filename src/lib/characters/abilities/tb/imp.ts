import { deathBlockedBy, deathRedirectAllowed, starpassTo } from '../deaths';
import { isHealthy } from '../health';
import type { CharacterModule, PlannedDeath, Resolution } from '../types';

/** Outcomes the night_outcome type names after a character; any other blocker is plain 'blocked'. */
const NAMED_BLOCKS = new Set(['blocked_by_monk', 'blocked_by_soldier']);

const nothing = (outcome: string, abilityWorked = true): Resolution =>
  ({ outcome, deaths: [], effects: [], roleChanges: [], revivals: [], choices: [], abilityWorked, roleChangeCause: 'ability' });

export const imp: CharacterModule = {
  id: 'imp',
  /**
   * Each night the Imp picks a player who dies. Picking themself, they die and a Minion becomes
   * the Imp. The Storyteller confirms or changes the result.
   */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return nothing('poisoned_no_effect', false);
    const target = state.seats.find(s => s.seatId === action.targetSeatIds[0]);
    if (!target || !target.aliveAtDusk) return nothing('recorded');

    const self = target.seatId === me.seatId;
    const death: PlannedDeath = {
      seatId: target.seatId, cause: self ? 'starpass_self_kill' : 'demon_kill', sourceCharacterId: 'imp', sourceSeatId: me.seatId,
    };
    const blocker = deathBlockedBy(death, state);
    if (blocker) {
      const named = `blocked_by_${blocker}`;
      return nothing(NAMED_BLOCKS.has(named) ? named : 'blocked');
    }

    if (self) {
      const next = starpassTo(state, me.seatId);
      return {
        ...nothing('kill_succeeded'),
        deaths: [death],
        roleChanges: next ? [{ seatId: next, toCharacterId: 'imp', toAlignment: 'evil' }] : [],
        choices: ['new_demon'],
        roleChangeCause: 'starpass',
      };
    }
    return {
      ...nothing('kill_succeeded'),
      deaths: [death],
      choices: deathRedirectAllowed(death, state) ? ['death_redirect'] : [],
    };
  },
};
