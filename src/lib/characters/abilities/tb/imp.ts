import { getCharacter } from '@/lib/characters';
import { deathBlockedBy, deathRedirectAllowed, takesOverFromDemon } from '../deaths';
import { isHealthy } from '../health';
import type { CharacterModule, NightState, PlannedDeath, Resolution } from '../types';

/** Outcomes the night_outcome type names after a character; any other blocker is plain 'blocked'. */
const NAMED_BLOCKS = new Set(['blocked_by_monk', 'blocked_by_soldier']);

const nothing = (outcome: string): Resolution =>
  ({ outcome, deaths: [], effects: [], roleChanges: [], revivals: [], choices: [] });

/**
 * Who becomes the Demon when this Demon kills themself: a living Minion whose ability takes over
 * (the Scarlet Woman, alive, healthy and with 5 or more alive at dusk), otherwise the first living
 * Minion by seat number. Null when no Minion is alive.
 */
export function starpassTo(state: NightState, demonSeatId: string): string | null {
  const alive = state.seats.filter(s => s.aliveAtDusk);
  const minions = alive
    .filter(s => s.seatId !== demonSeatId && getCharacter(s.characterId).team === 'minion')
    .sort((a, b) => a.seatNumber - b.seatNumber);
  const takesOver = minions.find(s => takesOverFromDemon(s, alive.length, isHealthy(s, state.effects)));
  return (takesOver ?? minions[0])?.seatId ?? null;
}

export const imp: CharacterModule = {
  id: 'imp',
  /**
   * Each night the Imp picks a player who dies. Picking themself, they die and a Minion becomes
   * the Imp. The Storyteller confirms or changes the result.
   */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return nothing('poisoned_no_effect');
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
      };
    }
    return {
      ...nothing('kill_succeeded'),
      deaths: [death],
      choices: deathRedirectAllowed(death, state) ? ['death_redirect'] : [],
    };
  },
};
