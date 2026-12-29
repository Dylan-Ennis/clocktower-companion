import { nearestLiving } from '@/lib/rules/infoHelpers';
import { allOf, answer, anyOf, characterName, demonsIn, MUST_LIE, teamOf, whenItWorks, whileAlive, who } from '../explain';
import type { CharacterModule, SeatState } from '../types';

type Explain = NonNullable<CharacterModule['explain']>;

/** The closest Townsfolk each way round. Death doesn't change who they are. */
export function nearestTownsfolk(seats: { seatId: string; characterId: string }[], seatId: string): string[] {
  return nearestLiving(seats, seatId, s => teamOf(s) === 'townsfolk').map(s => s.seatId);
}

/** Seats between two players, the shorter way round. */
function apart(a: SeatState, b: SeatState, seats: number): number {
  const d = Math.abs(a.seatNumber - b.seatNumber);
  return Math.min(d, seats - d);
}

/** What the Storyteller reads for each Sects & Violets character whose turn has no result to confirm, or needs a word beside it. */
export const explanations: Partial<Record<string, Explain>> = {
  clockmaker: whileAlive(x => {
    const { seats } = x.state;
    const pairs = demonsIn(seats).flatMap(d => seats.filter(s => teamOf(s) === 'minion').map(m => ({ d, m, n: apart(d, m, seats.length) })));
    if (!pairs.length) return [];
    const near = pairs.reduce((best, p) => (p.n < best.n ? p : best));
    return answer(`${near.n}. That is how many seats apart ${who(near.d.seatId)} and ${who(near.m.seatId)} are.`, x);
  }),
  dreamer: whileAlive(x => {
    const target = x.state.seats.find(s => s.seatId === x.action?.targetSeatIds[0]);
    if (!target) return [];
    const name = characterName(target.characterId);
    const other = ['townsfolk', 'outsider'].includes(teamOf(target)) ? 'evil' : 'good';
    const is = `${who(target.seatId)} is the ${name}.`;
    return [x.mustLie ? `${is} It must be false: send a good and an evil character, and neither may be the ${name}.`
      : `${is} Send two characters: the ${name} and any ${other} one.`];
  }),
  mathematician: whileAlive(x => {
    // The Demon's or another player's doing, not the Mathematician's own trouble.
    const touched = x.state.seats.filter(s => s.seatId !== x.me.seatId && (x.conditions[s.seatId] ?? []).some(c => c.bySeatId !== s.seatId));
    return [touched.length
      ? `Poisoned, drunk or given false info by another character: ${allOf(touched.map(s => s.seatId))}. Count the ones whose ability really went wrong.`
      : 'Nobody else is poisoned or drunk now, so the true answer is most likely 0.', ...(x.mustLie ? [MUST_LIE] : [])];
  }),
  flowergirl: whileAlive(x => {
    if (!x.day) return [];
    const { yesVoterSeatIds, votesComplete } = x.day;
    const voted = demonsIn(x.atDusk).filter(d => yesVoterSeatIds.includes(d.seatId));
    if (voted.length) return answer(`yes, the Demon voted (${allOf(voted.map(s => s.seatId))}).`, x);
    return votesComplete ? answer('no, the Demon did not vote.', x)
      : [`Not every vote was saved with a name. Did ${anyOf(demonsIn(x.atDusk).map(s => s.seatId))} vote today?`];
  }),
  towncrier: whileAlive(x => {
    if (!x.day) return [];
    const { nominatorSeatIds } = x.day;
    const minions = x.atDusk.filter(s => teamOf(s) === 'minion' && nominatorSeatIds.includes(s.seatId));
    return answer(minions.length ? `yes, a Minion nominated (${allOf(minions.map(s => s.seatId))}).` : 'no Minion nominated.', x);
  }),
  oracle: whileAlive(x => {
    const evil = x.state.seats.filter(s => !s.alive && s.alignment === 'evil');
    return answer(evil.length ? `${evil.length}. Dead and evil: ${allOf(evil.map(s => s.seatId))}.` : '0. No dead player is evil.', x);
  }),
  seamstress: whileAlive(x => {
    const [a, b] = (x.action?.targetSeatIds ?? []).map(id => x.state.seats.find(s => s.seatId === id));
    if (!a || !b) return [];
    const same = a.alignment === b.alignment;
    const [first, ...rest] = answer(same ? 'on the same side.' : 'not on the same side.', x);
    return [`${who(a.seatId)} is ${a.alignment} and ${who(b.seatId)} is ${b.alignment}. ${first}`, ...rest];
  }),
  philosopher: x => {
    const taken = x.action?.targetCharacterId;
    if (!taken || !x.worked) return [];
    return x.state.seats.filter(s => s.characterId === taken && s.seatId !== x.me.seatId)
      .map(s => `${who(s.seatId)} is the ${characterName(taken)}, so they are drunk for as long as ${who(x.me.seatId)} lives.`);
  },
  snakecharmer: x => {
    const target = x.state.seats.find(s => s.seatId === x.action?.targetSeatIds[0]);
    return target && x.worked && teamOf(target) !== 'demon' ? [`${who(target.seatId)} is not the Demon, so nothing changes.`] : [];
  },
  witch: whenItWorks(target => [`If ${who(target)} nominates tomorrow, they die.`]),
  cerenovus: whenItWorks((target, x) => (x.action?.targetCharacterId
    ? [`Tomorrow ${who(target)} must convince everyone that they are the ${characterName(x.action.targetCharacterId)}, or you may execute them. Tell them privately.`] : [])),
  pithag: whenItWorks((target, x) => {
    const to = x.action?.targetCharacterId;
    if (!to) return [];
    if (x.state.seats.some(s => s.characterId === to)) return [`The ${characterName(to)} is already in play, so nothing happens.`];
    const side = x.state.seats.find(s => s.seatId === target)?.alignment;
    return [`${who(target)} becomes the ${characterName(to)} and stays ${side}. Save it under Storyteller rulings.`,
      ...(teamOf({ characterId: to }) === 'demon' ? ['That makes a new Demon, so you decide who dies tonight.'] : [])];
  }),
  sage: x => {
    if (x.me.alive || !x.killedByDemon) return [];
    const demons = anyOf(demonsIn(x.state.seats).map(s => s.seatId));
    return [`The Demon killed ${who(x.me.seatId)}. ${x.mustLie ? `It must be false: send them two names, and neither may be ${demons}.` : `Send them two names: ${demons} and any other player.`}`];
  },
  sweetheart: x => (x.me.alive || !x.worked ? [] : [`${who(x.me.seatId)} died, so one player is drunk for the rest of the game. Pick who in the grimoire.`]),
  barber: x => {
    const demons = demonsIn(x.state.seats).filter(s => s.alive).map(s => s.seatId);
    return x.me.alive || !x.worked || !demons.length ? []
      : [`${who(x.me.seatId)} died, so ${anyOf(demons)} may swap the characters of two players tonight. Ask them privately, then save it under Storyteller rulings.`];
  },
  nodashii: x => {
    const poisoned = x.state.effects.filter(e => e.effect === 'poisoned' && e.sourceSeatId === x.me.seatId).map(e => e.seatId);
    return x.worked && x.me.alive && poisoned.length
      ? [`${allOf(poisoned)} ${poisoned.length === 1 ? 'is' : 'are'} poisoned for as long as ${who(x.me.seatId)} lives.`] : [];
  },
  vigormortis: x => {
    const victim = x.kills.find(id => x.state.seats.some(s => s.seatId === id && teamOf(s) === 'minion'));
    if (!victim) return [];
    const beside = nearestTownsfolk(x.state.seats, victim);
    return [`${who(victim)} keeps their ability while ${who(x.me.seatId)} lives${beside.length ? `, and poisons a Townsfolk beside them: ${anyOf(beside)}. Pick who in the grimoire` : ''}.`];
  },
  vortox: x => (x.worked && x.me.alive ? ['If nobody is executed tomorrow, evil wins.'] : []),
};
