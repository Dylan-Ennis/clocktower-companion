import { getCharacter } from '@/lib/characters';
import { seededPick } from '@/lib/rules/seeded';
import { charOf, checkDraft, infoResult, isEvil, renderDraft, seatById, validCharacter } from '@/lib/rules/infoHelpers';
import { isHealthy } from '../health';
import type { CharacterModule } from '../types';

export const grandmother: CharacterModule = {
  id: 'grandmother',
  info: {
    firstNightOnly: true,
    /** First night: one good player other than her, picked by the seed so a reload never changes it. */
    suggest(ctx) {
      if (ctx.night !== 1) return null;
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
    valid: (draft, ctx) => ctx.night === 1 && validCharacter(draft, ctx) && draft.type === 'character' && !!draft.playerSeatId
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
        seatId: draft.playerSeatId, effect: 'grandchild', sourceSeatId: me.seatId, sourceCharacterId: 'grandmother', needsLiveSource: false, endsPhase: null,
      }];
    },
  },
};
