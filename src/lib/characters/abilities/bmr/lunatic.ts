import type { Team } from '@/lib/characters';
import { seededPick } from '@/lib/rules/seeded';
import { charOf, inGame, renderDemonInfo, teamOf, TEAM_INFO_MIN_PLAYERS } from '@/lib/rules/infoHelpers';
import type { InfoContext } from '@/lib/rules/info';
import type { CharacterModule } from '../types';

const realMinions = (ctx: InfoContext) => ctx.seats.filter(s => teamOf(s) === 'minion').length;

/** One other, non-Minion player per real Minion, in seat order. */
export function suggestLunaticMinions(seats: readonly { seatId: string; team: Team }[], receiverSeatId: string, seed: string): string[] {
  const pool = seats.filter(s => s.team !== 'minion' && s.seatId !== receiverSeatId);
  const count = Math.min(seats.filter(s => s.team === 'minion').length, pool.length);
  const picked = new Set<string>();
  for (let i = 0; i < count; i++) {
    picked.add(seededPick(`${seed}:${receiverSeatId}:${i}`, pool.filter(s => !picked.has(s.seatId))).seatId);
  }
  return seats.filter(s => picked.has(s.seatId)).map(s => s.seatId);
}

export const lunatic: CharacterModule = {
  id: 'lunatic',
  /** They believe they are a Demon and choose like one, but nothing comes of it. */
  showsAs: 'demon',
  neverWorks: true,
  wakesAtOwnOrder: true,
  /** The real Demon is told who the Lunatic is, with its own Minion and Demon info, and each night whom they chose. */
  toldToDemon: true,
  demonWaitsForMe: true,
  info: {
    atStart: true,
    firstNightOnly: true,
    /**
     * First night, in games big enough for Demon info: as many players as there are real Minions,
     * none of them a Minion or the Lunatic, and the game's own bluffs. The Storyteller may change any of it.
     */
    suggest(ctx) {
      if (ctx.night !== 1 || ctx.seats.length < TEAM_INFO_MIN_PLAYERS) return null;
      const minionSeatIds = suggestLunaticMinions(ctx.seats.map(s => ({ seatId: s.seatId, team: teamOf(s) })), ctx.receiverSeatId, ctx.seed);
      return { type: 'demon_info', minionSeatIds, bluffIds: ctx.bluffs };
    },
    // Nothing in the grimoire to check it against.
    check: () => ({ truth: 'n_a', involvesRegistration: false }),
    /** The right number of different other players, and three different good characters. */
    valid(draft, ctx) {
      if (draft.type !== 'demon_info' || ctx.night !== 1 || ctx.seats.length < TEAM_INFO_MIN_PLAYERS) return false;
      const { minionSeatIds, bluffIds } = draft;
      if (!Array.isArray(minionSeatIds) || !Array.isArray(bluffIds)) return false;
      return minionSeatIds.length === realMinions(ctx) && new Set(minionSeatIds).size === minionSeatIds.length
        && minionSeatIds.every(id => inGame(ctx, id) && id !== ctx.receiverSeatId)
        && bluffIds.length === 3 && new Set(bluffIds).size === 3 && bluffIds.every(id => charOf(id)?.defaultAlignment === 'good');
    },
    render: (draft, ctx) => (draft.type === 'demon_info' ? renderDemonInfo(draft, ctx) : ''),
  },
};
