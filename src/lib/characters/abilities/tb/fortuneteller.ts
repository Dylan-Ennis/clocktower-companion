import type { InfoContext } from '@/lib/rules/info';
import { checkDraft, renderDraft, seatById, teamOf, wholeIn } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

/** Whether either pick is the Demon or the red herring. */
const yes = (ctx: InfoContext) =>
  ctx.picks.some(id => {
    const s = seatById(ctx, id);
    return !!s && (teamOf(s) === 'demon' || s.seatId === ctx.redHerringSeatId);
  });

export const fortuneteller: CharacterModule = {
  id: 'fortuneteller',
  needsRedHerring: true,
  info: {
    suggest: ctx => (ctx.picks.length === 2 ? { type: 'number', number: yes(ctx) ? 1 : 0 } : null),
    check: (draft, ctx) => checkDraft(draft, ctx, {
      number: n => ({ truth: n === (yes(ctx) ? 1 : 0), involved: ctx.picks.map(id => seatById(ctx, id)) }),
    }),
    valid: draft => draft.type === 'number' && wholeIn(draft.number, 1),
    render: (draft, ctx) => renderDraft(draft, ctx, { number: n => (n === 1 ? 'Yes: one of them is the Demon.' : 'No: neither of them is the Demon.') }),
  },
};
