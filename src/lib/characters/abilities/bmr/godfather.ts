import { checkDraft, outsidersInPlay, renderDraft, validCharacterList } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

export const godfather: CharacterModule = {
  id: 'godfather',
  info: {
    /** First night: the real Outsiders in play, in seat order (the Drunk shows as the Drunk). Empty when there are none. */
    suggest: ctx => (ctx.night === 1 ? { type: 'characters', characterIds: outsidersInPlay(ctx) } : null),
    check: (draft, ctx) => checkDraft(draft, ctx),
    valid: (draft, ctx) => validCharacterList(draft, ctx),
    render: (draft, ctx) => renderDraft(draft, ctx),
  },
};
