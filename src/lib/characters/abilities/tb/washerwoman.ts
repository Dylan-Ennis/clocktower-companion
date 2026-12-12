import { checkDraft, renderDraft, suggestPair, validPair } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

export const washerwoman: CharacterModule = {
  id: 'washerwoman',
  info: {
    suggest: ctx => suggestPair('townsfolk', ctx, null),
    check: (draft, ctx) => checkDraft(draft, ctx),
    valid: (draft, ctx) => validPair('townsfolk', draft, ctx),
    render: (draft, ctx) => renderDraft(draft, ctx),
  },
};
