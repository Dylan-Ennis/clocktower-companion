import { checkDraft, isEvil, livingNeighbours, renderDraft, wholeIn } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

export const empath: CharacterModule = {
  id: 'empath',
  info: {
    followsNight: true,
    suggest: ctx => ({ type: 'number', number: livingNeighbours(ctx).filter(isEvil).length }),
    check: (draft, ctx) => checkDraft(draft, ctx, {
      number: n => {
        const near = livingNeighbours(ctx);
        return { truth: n === near.filter(isEvil).length, involved: near };
      },
    }),
    valid: draft => draft.type === 'number' && wholeIn(draft.number, 2),
    render: (draft, ctx) => renderDraft(draft, ctx, { number: n => `${n} of your living neighbours ${n === 1 ? 'is' : 'are'} evil.` }),
  },
};
