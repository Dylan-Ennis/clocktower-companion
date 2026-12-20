import { getCharacter } from '@/lib/characters';
import { seededPick } from '@/lib/rules/seeded';
import { charOf, checkDraft, infoResult, isEvil, renderDraft, seatById, validCharacter } from '@/lib/rules/infoHelpers';
import { abilityDeath } from '../deaths';
import { isHealthy } from '../health';
import { resolution } from '../resolution';
import type { ActiveEffect, CharacterModule, NightState } from '../types';

/** Whether the Demon killed this Grandmother's grandchild tonight. Any other death leaves her be. */
const lostGrandchild = (seatId: string, effects: ActiveEffect[], deaths: Pick<NonNullable<NightState['deaths']>[number], 'seatId' | 'cause'>[]) =>
  effects.some(e => e.effect === 'grandchild' && e.sourceSeatId === seatId && deaths.some(d => d.seatId === e.seatId && d.cause === 'demon_kill'));

export const grandmother: CharacterModule = {
  id: 'grandmother',
  effectTraits: { grandchild: { needsLiveSource: true } },
  wakes: ({ night, seat, carried = [], tonightDeaths }) => night === 1 || lostGrandchild(seat.seatId, carried, tonightDeaths),
  /** She dies with her grandchild, if her ability works. */
  resolve(action, state) {
    const deaths = state.deaths?.slice(state.deathsBeforeRevival?.get(action.seatId) ?? 0) ?? [];
    if (!lostGrandchild(action.seatId, state.effects, deaths)) return resolution('no_action');
    const me = state.seats.find(s => s.seatId === action.seatId);
    if (!me || !isHealthy(me, state.effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
    return abilityDeath(me.seatId, action, state);
  },
  info: {
    firstNightOnly: true,
    repeatOnRevival: true,
    /** One good player other than her, picked by the seed so a reload never changes it. */
    suggest(ctx) {
      if (ctx.night !== 1 && !ctx.startsKnowingAgain) return null;
      const good = ctx.seats.filter(s => s.seatId !== ctx.receiverSeatId && !isEvil(s));
      if (good.length === 0) return null;
      const pick = seededPick(`${ctx.seed}:${ctx.receiverSeatId}`, good);
      return { type: 'character', characterId: pick.characterId, playerSeatId: pick.seatId };
    },
    /** True only for a good player with that character: an evil one is false even with the right character. */
    check(draft, ctx) {
      if (draft.type !== 'character') return checkDraft(draft, ctx);
      const s = seatById(ctx, draft.playerSeatId);
      return infoResult(!!s && !isEvil(s) && s.characterId === draft.characterId, [s]);
    },
    valid: (draft, ctx) => (ctx.night === 1 || !!ctx.startsKnowingAgain) && validCharacter(draft, ctx) && draft.type === 'character' && !!draft.playerSeatId
      && draft.playerSeatId !== ctx.receiverSeatId && !!charOf(draft.characterId),
    render: (draft, ctx) => renderDraft(draft, ctx, {
      character: d => `Your grandchild is ${seatById(ctx, d.playerSeatId)?.name ?? '?'}, the ${getCharacter(d.characterId).name}.`,
    }),
    /**
     * The grandchild is marked for good, but only if she was healthy: an ability used while drunk or
     * poisoned is wasted. Her info may be false then, and nobody is marked.
     */
    onSent(draft, ctx) {
      const me = seatById(ctx, ctx.receiverSeatId);
      if (draft.type !== 'character' || !draft.playerSeatId || !me || !isHealthy(me, ctx.effects)) return [];
      return [{
        seatId: draft.playerSeatId, effect: 'grandchild', sourceSeatId: me.seatId, sourceCharacterId: 'grandmother', needsLiveSource: true, endsPhase: null,
      }];
    },
  },
};
