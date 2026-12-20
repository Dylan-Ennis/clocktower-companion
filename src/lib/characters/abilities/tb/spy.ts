import { checkDraft, renderDraft } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

export const spy: CharacterModule = {
  id: 'spy',
  registersAs: { teams: ['townsfolk', 'outsider'], alignment: 'good' },
  /** Sees the whole grimoire. */
  info: {
    suggest: () => ({ type: 'grimoire' }),
    check: (draft, ctx) => checkDraft(draft, ctx),
    valid: draft => draft.type === 'grimoire',
    render: (draft, ctx) => renderDraft(draft, ctx),
  },
};
