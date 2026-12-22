import { charName, checkDraft, renderDraft, suggestCharacterOf, validCharacter } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

/** Learns the character of the player who died by execution that day. */
export const undertaker: CharacterModule = {
  id: 'undertaker',
  wakes: ({ today }) => today.deaths.some(death => death.cause === 'execution' || death.cause === 'virgin_trigger'),
  info: {
    suggest: ctx => suggestCharacterOf(ctx, ctx.executedSeatId),
    check: (draft, ctx) => checkDraft(draft, ctx, { characterSeatId: () => ctx.executedSeatId }),
    valid: (draft, ctx) => validCharacter(draft, ctx),
    render: (draft, ctx) => renderDraft(draft, ctx, { character: d => `The player executed today was the ${charName(d.characterId)}.` }),
  },
};
