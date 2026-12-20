import { charName, checkDraft, renderDraft, suggestCharacterOf, validCharacter } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

/** Learns the character of the player executed in the day before. */
export const undertaker: CharacterModule = {
  id: 'undertaker',
  /** Wakes only after a day with an execution. */
  wakes: ctx => ctx.executedToday,
  info: {
    suggest: ctx => suggestCharacterOf(ctx, ctx.executedSeatId),
    check: (draft, ctx) => checkDraft(draft, ctx, { characterSeatId: () => ctx.executedSeatId }),
    valid: (draft, ctx) => validCharacter(draft, ctx),
    render: (draft, ctx) => renderDraft(draft, ctx, { character: d => `The player executed today was the ${charName(d.characterId)}.` }),
  },
};
