import type { InfoContext } from '@/lib/rules/info';
import { canRegister, checkDraft, renderDraft, seatById, teamOf, wholeIn } from '@/lib/rules/infoHelpers';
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
    followsNight: true,
    suggest: ctx => (ctx.picks.length === 2 ? { type: 'number', number: yes(ctx) ? 1 : 0 } : null),
    check: (draft, ctx) => checkDraft(draft, ctx, {
      number: n => {
        const detected = yes(ctx);
        // A real Demon or the red herring already guarantees Yes. Only a possible Demon can turn No into Yes.
        const involved = detected ? [] : ctx.picks.map(id => seatById(ctx, id)).filter(s => canRegister(ctx, s, 'demon'));
        return { truth: n === (detected ? 1 : 0), involved };
      },
    }),
    valid: draft => draft.type === 'number' && wholeIn(draft.number, 1),
    render: (draft, ctx) => renderDraft(draft, ctx, {
      number: n => (n === 1 ? 'Yes: at least one registers as a Demon.' : 'No: neither registers as a Demon.'),
    }),
  },
};
