import { checkDraft, evilPairs, renderDraft, wholeIn } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

export const chef: CharacterModule = {
  id: 'chef',
  info: {
    suggest: ctx => ({ type: 'number', number: evilPairs(ctx) }),
    check: (draft, ctx) => checkDraft(draft, ctx, { number: n => ({ truth: n === evilPairs(ctx), involved: ctx.seats }) }),
    valid: draft => draft.type === 'number' && wholeIn(draft.number, 15),
    render: (draft, ctx) => renderDraft(draft, ctx, {
      number: n => (n === 1 ? 'There is 1 pair of evil players sitting next to each other.' : `There are ${n} pairs of evil players sitting next to each other.`),
    }),
  },
};
