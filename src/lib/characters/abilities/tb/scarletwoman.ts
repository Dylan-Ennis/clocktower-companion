import type { CharacterModule } from '../types';

export const scarletwoman: CharacterModule = {
  id: 'scarletwoman',
  /** Wakes only on the night after she became the Demon, to learn it. */
  wakes: ctx => ctx.seat.seatId === ctx.becameDemonTodaySeatId,
  /** Becomes the Demon that died, if 5 or more were alive just before, while she is alive and healthy. */
  onDemonDeath(holder, aliveBeforeDeath, healthy, deadDemon) {
    if (!holder.aliveAtDusk || !healthy || aliveBeforeDeath < 5) return null;
    // Every caller in the app names the Demon that died; without one, Trouble Brewing's only Demon.
    return { becomesCharacterId: deadDemon?.characterId ?? 'imp' };
  },
};
