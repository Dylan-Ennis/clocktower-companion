import { checkDraft, infoResult, listNames, charName, registers, renderDraft, teamOf, validCharacterList } from '@/lib/rules/infoHelpers';
import type { InfoContext } from '@/lib/rules/info';
import type { CharacterModule } from '../types';

/** The real Outsiders in play, as characters in seat order. */
const outsidersInPlay = (ctx: InfoContext) => ctx.seats.filter(s => teamOf(s) === 'outsider').map(s => s.characterId);

export const godfather: CharacterModule = {
  id: 'godfather',
  /** On the first night he only learns the Outsiders. */
  prompt: (base, { night }) => (night === 1 ? null : base),
  info: {
    firstNightOnly: true,
    /** First night: the real Outsiders in play, in seat order (the Drunk shows as the Drunk). Empty when there are none. */
    suggest: ctx => (ctx.night === 1 ? { type: 'characters', characterIds: outsidersInPlay(ctx) } : null),
    check: (draft, ctx) => checkDraft(draft, ctx, {
      characters: ids => {
        const real = outsidersInPlay(ctx);
        // A Spy or Recluse in play may register as an Outsider (or not), so the Storyteller decides.
        return infoResult(ids.length === real.length && ids.every(id => real.includes(id)), ctx.seats.filter(registers));
      },
    }),
    valid: (draft, ctx) => ctx.night === 1 && validCharacterList(draft, ctx),
    render: (draft, ctx) => renderDraft(draft, ctx, {
      characters: ids => (ids.length ? `The Outsiders in play: ${listNames(ids.map(charName))}.` : 'There are no Outsiders in play.'),
    }),
  },
};
