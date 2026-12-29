/**
 * The plain sentences under "What happens" in a night row. Each character's module writes its own
 * (`explain`); these are the pieces they share. A player is written `{seatId}`, and the screen puts
 * the name in, so nothing here needs to know what anyone is called.
 */
import { getCharacter } from '@/lib/characters';
import { canUseAbility } from './health';
import type { CharacterModule, Explanation, NightState } from './types';

export const who = (seatId: string): string => `{${seatId}}`;
export const characterName = (id: string): string => getCharacter(id).name;
export const teamOf = (seat: { characterId: string }) => getCharacter(seat.characterId).team;
export const demonsIn = (seats: NightState['seats']) => seats.filter(s => teamOf(s) === 'demon');
export const anyOf = (seatIds: string[]): string => seatIds.map(who).join(' or ');
export const allOf = (seatIds: string[]): string =>
  (seatIds.length < 2 ? seatIds.map(who).join('') : `${seatIds.slice(0, -1).map(who).join(', ')} and ${who(seatIds.at(-1)!)}`);

export const MUST_LIE = 'It must be false: send anything except the true answer.';
/** The true answer, and the reminder when a Vortox forbids it. */
export const answer = (truth: string, x: Explanation): string[] => [`The true answer: ${truth}`, ...(x.mustLie ? [MUST_LIE] : [])];

/** For an ability that does something to the chosen player: nothing to say before the choice, and one sentence when it fails. */
export function whenItWorks(lines: (target: string, x: Explanation) => string[]): NonNullable<CharacterModule['explain']> {
  return x => {
    const target = x.action?.targetSeatIds[0];
    if (!target) return [];
    return x.worked && canUseAbility(x.me) ? lines(target, x) : ['The ability does not work, so nothing happens.'];
  };
}

/** For what someone living is told tonight. */
export const whileAlive = (lines: NonNullable<CharacterModule['explain']>): NonNullable<CharacterModule['explain']> =>
  x => (canUseAbility(x.me) ? lines(x) : []);
