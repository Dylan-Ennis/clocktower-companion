import { checkDraft, renderDraft, suggestPair, teamOf, validPair } from '@/lib/rules/infoHelpers';
import type { CharacterModule } from '../types';

/** With no Outsider in play, the Librarian learns 0 instead of two players. */
export const librarian: CharacterModule = {
  id: 'librarian',
  info: {
    suggest: ctx => suggestPair('outsider', ctx, { type: 'number', number: 0 }),
    check: (draft, ctx) => checkDraft(draft, ctx, {
      number: n => ({
        truth: n === 0 && !ctx.seats.some(s => teamOf(s) === 'outsider'),
        involved: ctx.seats.filter(s => teamOf(s) === 'outsider'),
      }),
    }),
    valid: (draft, ctx) => (draft.type === 'number' ? draft.number === 0 : validPair('outsider', draft, ctx)),
    render: (draft, ctx) => renderDraft(draft, ctx, { number: () => 'There are no Outsiders in play.' }),
    // Only a Drunk acting as the Librarian can be an Outsider here. If they are the only one,
    // the true answer would point at themselves, so whatever they are shown is false.
    note: ctx => {
      const outsiders = ctx.seats.filter(s => teamOf(s) === 'outsider');
      return outsiders.length > 0 && outsiders.every(s => s.seatId === ctx.receiverSeatId)
        ? 'The Drunk is the only Outsider: any answer gives them false info.'
        : null;
    },
  },
};
