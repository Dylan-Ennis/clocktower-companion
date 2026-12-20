import { checkDraft, renderDraft, suggestPair, validPair } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

export const investigator: CharacterModule = {
  id: 'investigator',
  info: {
    suggest: ctx => suggestPair('minion', ctx, null),
    check: (draft, ctx) => checkDraft(draft, ctx),
    valid: (draft, ctx) => validPair('minion', draft, ctx),
    render: (draft, ctx) => renderDraft(draft, ctx),
  },
};
