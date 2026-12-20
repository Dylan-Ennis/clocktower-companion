import { checkDraft, renderDraft, wholeIn } from '@/lib/rules/infoHelpers';
import type { InfoContext } from '@/lib/rules/info';
import type { CharacterModule } from '../types';

/** How many of her two picks woke tonight because of their own ability. */
const wokeCount = (ctx: InfoContext) => ctx.picks.filter(id => ctx.wokeTonightSeatIds.includes(id)).length;

export const chambermaid: CharacterModule = {
  id: 'chambermaid',
  info: {
    /** Nothing until she has chosen. */
    suggest: ctx => (ctx.picks.length ? { type: 'number', number: wokeCount(ctx) } : null),
    // Whether a Spy or Recluse registers as something else has no part in who woke.
    check: (draft, ctx) => checkDraft(draft, ctx, { number: n => ({ truth: n === wokeCount(ctx), involved: [] }) }),
    valid: draft => draft.type === 'number' && wholeIn(draft.number, 2),
    render: (draft, ctx) => renderDraft(draft, ctx, {
      number: n => (n === 0
        ? 'Neither of the players you chose woke tonight because of their own ability.'
        : `${n} of the 2 players you chose woke tonight because of their own ability.`),
    }),
  },
};
