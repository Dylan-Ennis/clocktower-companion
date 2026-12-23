import { checkDraft, infoResult, listNames, charName, registers, renderDraft, teamOf, validCharacterList } from '@/lib/rules/infoHelpers';
import type { InfoContext } from '@/lib/rules/info';
import { abilityDeath } from '../deaths';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { CharacterModule } from '../types';

/** The real Outsiders in play, as characters in seat order. */
const outsidersInPlay = (ctx: InfoContext) => ctx.seats.filter(s => teamOf(s) === 'outsider').map(s => s.characterId);

export const godfather: CharacterModule = {
  id: 'godfather',
  outsiderShifts: [1, -1],
  /** On later nights only after a day an Outsider died, whatever killed them: one kill, however many died. */
  wakes: ({ night, today }) => night === 1 || today.deaths.some(d => d.team === 'outsider'),
  /** On the first night he only learns the Outsiders. */
  prompt: (base, { night }) => (night === 1 ? null : base),
  resolve(action, state) {
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    const target = action.targetSeatIds[0];
    return target === undefined ? resolution('no_action') : abilityDeath(target, action, state);
  },
  info: {
    firstNightOnly: true,
    /** First night: the real Outsiders in play, in seat order (the Drunk shows as the Drunk). Empty when there are none. */
    suggest: ctx => (ctx.night === 1 || ctx.startsKnowingAgain ? { type: 'characters', characterIds: outsidersInPlay(ctx) } : null),
    check: (draft, ctx) => checkDraft(draft, ctx, {
      characters: ids => {
        const real = outsidersInPlay(ctx);
        // A Spy or Recluse in play may register as an Outsider (or not), so the Storyteller decides.
        return infoResult(ids.length === real.length && ids.every(id => real.includes(id)), ctx.seats.filter(registers));
      },
    }),
    valid: (draft, ctx) => (ctx.night === 1 || !!ctx.startsKnowingAgain) && validCharacterList(draft, ctx),
    render: (draft, ctx) => renderDraft(draft, ctx, {
      characters: ids => (ids.length ? `The Outsiders in play: ${listNames(ids.map(charName))}.` : 'There are no Outsiders in play.'),
    }),
  },
};
