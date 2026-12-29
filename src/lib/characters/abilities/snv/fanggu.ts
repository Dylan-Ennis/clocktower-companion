import { getCharacter } from '@/lib/characters';
import { demonAttack } from '../deaths';
import { resolution } from '../resolution';
import type { CharacterModule } from '../types';

export const fanggu: CharacterModule = {
  id: 'fanggu',
  outsiderShifts: [1],
  mustConfirm: true,
  /**
   * The first Outsider a Fang Gu would kill becomes an evil Fang Gu, and the attacker dies instead.
   * Once per game for every Fang Gu together, so the mark is looked for on any seat. An attack that
   * fails is no kill, so the jump is still to come.
   */
  resolve(action, state) {
    const attack = demonAttack(action, state);
    const target = state.seats.find(s => s.seatId === attack.deaths[0]?.seatId);
    const jumped = state.effects.some(e => e.effect === 'used' && e.sourceCharacterId === 'fanggu');
    if (!target || jumped || getCharacter(target.characterId).team !== 'outsider') return attack;
    const { seatId } = action;
    return resolution('kill_succeeded', {
      deaths: [{ seatId, cause: 'starpass_self_kill', sourceCharacterId: 'fanggu', sourceSeatId: seatId }],
      roleChanges: [{ seatId: target.seatId, toCharacterId: 'fanggu', toAlignment: 'evil' }],
      roleChangeCause: 'starpass',
      effects: [{ seatId, effect: 'used', sourceSeatId: seatId, sourceCharacterId: 'fanggu', needsLiveSource: false }],
    });
  },
};
