import { checkDraft, renderDraft, suggestCharacterOf, validCharacter } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

/** On dying at night, learns the character of the player they pick. */
export const ravenkeeper: CharacterModule = {
  id: 'ravenkeeper',
  info: {
    suggest: ctx => suggestCharacterOf(ctx, ctx.picks[0]),
    check: (draft, ctx) => checkDraft(draft, ctx),
    valid: (draft, ctx) => validCharacter(draft, ctx),
    render: (draft, ctx) => renderDraft(draft, ctx),
  },
};
