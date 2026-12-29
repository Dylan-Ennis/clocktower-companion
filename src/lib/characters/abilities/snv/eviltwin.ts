import { getCharacter, TRAVELLER_ID } from '@/lib/characters';
import { nameOf, renderDraft } from '@/lib/rules/infoHelpers';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule } from '../types';

export const eviltwin: CharacterModule = {
  id: 'eviltwin',
  mustConfirm: true,
  hasTwin: true,
  /** The Storyteller picks a living player on the other side. Each twin learns who the other is, and their character. */
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me) return resolution('no_action', { abilityWorked: false });
    const twins = state.seats
      .filter(s => s.alive && s.alignment !== me.alignment && s.characterId !== TRAVELLER_ID)
      .map(s => ({
        seatId: s.seatId,
        infoFor: [
          { seatId: me.seatId, draft: { type: 'players' as const, playerSeatIds: [s.seatId], characterId: s.characterId } },
          { seatId: s.seatId, draft: { type: 'players' as const, playerSeatIds: [me.seatId], characterId: 'eviltwin' } },
        ],
      }));
    return resolution('recorded', {
      abilityWorked: isHealthy(me, state.effects), choices: twins.length ? [{ kind: 'pick_twin', twins }] : [],
    });
  },
  stepInfoText(draft, ctx) {
    if (draft.type !== 'players' || !draft.characterId) return renderDraft(draft, ctx);
    const other = nameOf(ctx, draft.playerSeatIds[0]);
    // The Evil Twin can be good (made by the Pit-Hag): then the other player is the evil one of the pair.
    const holder = draft.characterId === 'eviltwin' ? draft.playerSeatIds[0] : ctx.receiverSeatId;
    if (ctx.seats.find(s => s.seatId === holder)?.alignment === 'good') {
      return draft.characterId === 'eviltwin' ? `${other} is the Evil Twin, but is good. You are the evil one of the pair.`
        : `Your evil twin is ${other}, the ${getCharacter(draft.characterId).name}. You are the good twin.`;
    }
    return draft.characterId === 'eviltwin' ? `${other} is the Evil Twin. You are the good twin.`
      : `Your good twin is ${other}, the ${getCharacter(draft.characterId).name}.`;
  },
};
