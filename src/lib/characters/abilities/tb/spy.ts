import { getScript } from '@/lib/characters';
import { checkDraft, renderDraft, seatById } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

export const spy: CharacterModule = {
  id: 'spy',
  registersAs: { teams: ['townsfolk', 'outsider'], alignment: 'good' },
  /** Sees the whole grimoire. */
  info: {
    suggest: () => ({ type: 'grimoire' }),
    check: (draft, ctx) => draft.type === 'grimoire' && draft.playerSeatIds?.length
      ? { truth: 'false', involvesRegistration: false } : checkDraft(draft, ctx),
    valid(draft, ctx) {
      if (draft.type !== 'grimoire') return false;
      const { playerSeatIds, characterIds } = draft;
      if (!playerSeatIds && !characterIds) return true;
      if (!ctx.poisonedSeatIds.includes(ctx.receiverSeatId) || !playerSeatIds?.length || characterIds?.length !== playerSeatIds.length) return false;
      const roles = getScript('trouble-brewing').characterIds;
      return new Set(playerSeatIds).size === playerSeatIds.length
        && playerSeatIds.every(id => !!seatById(ctx, id)) && characterIds.every(id => roles.includes(id));
    },
    render: (draft, ctx) => renderDraft(draft, ctx),
  },
};
