/**
 * Shared pieces of per-character info, used by the character modules' info hooks: finding
 * seats, living neighbours, evil pairs, whether a seat could register as something else, and
 * the default truth check and sentence for each kind of answer.
 *
 * This file never imports the ability registry (the registry imports the modules, and the
 * modules import this file). The registry hands it the registration lookup instead.
 */
import { getCharacter, type Team } from '@/lib/characters';
import type { CharacterModule } from '@/lib/characters/abilities/types';
import type { InfoContext, InfoDraft, InfoSeat } from '@/lib/rules/info';

type InfoCheck = { truth: 'true' | 'false' | 'n_a'; involvesRegistration: boolean };
type Registration = CharacterModule['registersAs'];

// ---------------------------------------------------------------- registration

let registrationOf: ((characterId: string) => Registration) | null = null;

/** Called once by the ability registry, so `registers` can read each module's `registersAs`. */
export function setRegistrationLookup(lookup: (characterId: string) => Registration): void {
  registrationOf = lookup;
}

/** Whether this seat's character could register as something else (Spy, Recluse). */
export function registers(s: InfoSeat | undefined): boolean {
  if (!registrationOf) throw new Error('The ability registry has not been loaded');
  return !!s && !!registrationOf(s.characterId);
}

/** Whether this character could register as one of the given team (the Recluse as a Demon, the Spy as a Townsfolk). */
export function mayRegisterAs(characterId: string, team: Team): boolean {
  if (!registrationOf) throw new Error('The ability registry has not been loaded');
  return !!registrationOf(characterId)?.teams.includes(team);
}

// ---------------------------------------------------------------- seats and characters

export const charOf = (id: string) => {
  try { return getCharacter(id); } catch { return null; }
};
export const charName = (id: string) => getCharacter(id).name;
export const isEvil = (s: InfoSeat) => (s.alignment ?? getCharacter(s.characterId).defaultAlignment) === 'evil';
export const teamOf = (s: InfoSeat) => getCharacter(s.characterId).team;
export const seatById = (ctx: InfoContext, id: string | null | undefined) => ctx.seats.find(s => s.seatId === id);
export const nameOf = (ctx: InfoContext, id: string | null | undefined) => seatById(ctx, id)?.name ?? '?';
export const listNames = (names: string[]) => names.join(', ');
export const inGame = (ctx: InfoContext, id: unknown) => typeof id === 'string' && ctx.seats.some(s => s.seatId === id);
export const wholeIn = (n: unknown, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;

/** The nearest living seat in each direction around the circle (not the receiver). */
export function livingNeighbours(ctx: InfoContext): InfoSeat[] {
  return nearestLiving(ctx.seats, ctx.receiverSeatId, s => s.aliveNow);
}

/** The nearest living seat on each side of a seat: two, or one when it is the same seat both ways. `seats` in seat order. */
export function nearestLiving<S extends { seatId: string }>(seats: S[], seatId: string, isAlive: (seat: S) => boolean): S[] {
  const n = seats.length;
  const at = seats.findIndex(s => s.seatId === seatId);
  const found: S[] = [];
  for (const step of [-1, 1]) {
    for (let k = 1; k < n; k++) {
      const s = seats[(((at + step * k) % n) + n) % n];
      if (isAlive(s)) {
        if (!found.includes(s)) found.push(s);
        break;
      }
    }
  }
  return found;
}

/** Adjacent pairs around the whole circle where both are evil (dead players count). */
export function evilPairs(ctx: InfoContext): number {
  const n = ctx.seats.length;
  let pairs = 0;
  for (let i = 0; i < n; i++) if (isEvil(ctx.seats[i]) && isEvil(ctx.seats[(i + 1) % n])) pairs++;
  return pairs;
}

// ---------------------------------------------------------------- "one of two players is …"

/**
 * The first other seat (in seat order) on `team`, with the next other seat as the second player.
 * @param none what to suggest when nobody on that team is in play
 */
export function suggestPair(team: Team, ctx: InfoContext, none: InfoDraft | null): InfoDraft | null {
  const others = ctx.seats.filter(s => s.seatId !== ctx.receiverSeatId);
  const hit = others.find(s => teamOf(s) === team);
  if (!hit) return none;
  const at = others.indexOf(hit);
  const partner = [...others.slice(at + 1), ...others.slice(0, at)][0];
  if (!partner) return null;
  return { type: 'two_players_one_character', playerSeatIds: [hit.seatId, partner.seatId], characterId: hit.characterId };
}

/** Two different seats in the game and a character on `team`. */
export function validPair(team: Team, draft: InfoDraft, ctx: InfoContext): boolean {
  if (draft.type !== 'two_players_one_character') return false;
  const [a, b] = draft.playerSeatIds ?? [];
  return inGame(ctx, a) && inGame(ctx, b) && a !== b && charOf(draft.characterId)?.team === team;
}

// ---------------------------------------------------------------- "X is the …"

/** The real character of a seat, or null when there is no such seat yet. */
export function suggestCharacterOf(ctx: InfoContext, seatId: string | null | undefined): InfoDraft | null {
  const s = seatById(ctx, seatId);
  return s ? { type: 'character', characterId: s.characterId, playerSeatId: s.seatId } : null;
}

/** A known character, and a seat in the game if one is named. */
export function validCharacter(draft: InfoDraft, ctx: InfoContext): boolean {
  return draft.type === 'character' && !!charOf(draft.characterId) && (draft.playerSeatId === undefined || inGame(ctx, draft.playerSeatId));
}

// ---------------------------------------------------------------- truth

/** A truth result, flagged when any involved seat could register as something else. */
export const infoResult = (truth: boolean, involved: (InfoSeat | undefined)[]): InfoCheck =>
  ({ truth: truth ? 'true' : 'false', involvesRegistration: involved.some(registers) });

const NOT_CHECKED: InfoCheck = { truth: 'n_a', involvesRegistration: false };

export interface CheckParts {
  /** A number answer: whether it is true, and the seats a registration could change. Without it, numbers are not checked. */
  number?: (n: number) => { truth: boolean; involved: (InfoSeat | undefined)[] };
  /** Which seat a character answer is about (default: the named player, else the first pick). */
  characterSeatId?: (draft: Extract<InfoDraft, { type: 'character' }>) => string | null | undefined;
}

/** Whether the answer is true against the real grimoire, by the kind of answer. */
export function checkDraft(draft: InfoDraft, ctx: InfoContext, parts: CheckParts = {}): InfoCheck {
  switch (draft.type) {
    case 'two_players_one_character': {
      const two = draft.playerSeatIds.map(id => seatById(ctx, id));
      return infoResult(two.some(s => s?.characterId === draft.characterId), two);
    }
    case 'number': {
      if (!parts.number) return NOT_CHECKED;
      const { truth, involved } = parts.number(draft.number);
      return infoResult(truth, involved);
    }
    case 'character': {
      const s = seatById(ctx, parts.characterSeatId ? parts.characterSeatId(draft) : (draft.playerSeatId ?? ctx.picks[0]));
      return infoResult(!!s && s.characterId === draft.characterId, [s]);
    }
    default:
      return NOT_CHECKED;
  }
}

// ---------------------------------------------------------------- sentences

export interface RenderParts {
  /** The sentence for a number answer (default: the number itself). */
  number?: (n: number) => string;
  /** The sentence for a character answer (default: "<player> is the <character>."). */
  character?: (draft: Extract<InfoDraft, { type: 'character' }>) => string;
}

/** The grimoire as the Spy reads it: one line per seat, with its marks. */
export function grimoireLines(ctx: InfoContext): string {
  return ctx.seats
    .map(s => {
      const shown = s.drunkShownCharacterId ? ` (thinks ${charName(s.drunkShownCharacterId)})` : '';
      const marks = [
        !s.aliveNow && 'dead',
        ctx.poisonedSeatIds.includes(s.seatId) && 'poisoned',
        ctx.redHerringSeatId === s.seatId && 'red herring',
        ctx.protectedSeatId === s.seatId && 'protected',
        ctx.masterSeatId === s.seatId && 'master',
      ].filter(Boolean).map(m => ` · ${m}`).join('');
      return `${s.seatNumber}. ${s.name}: ${charName(s.characterId)}${shown}${marks}`;
    })
    .join('\n');
}

/** The exact sentence the player reads, by the kind of answer. */
export function renderDraft(draft: InfoDraft, ctx: InfoContext, parts: RenderParts = {}): string {
  switch (draft.type) {
    case 'two_players_one_character':
      return `One of ${nameOf(ctx, draft.playerSeatIds[0])} or ${nameOf(ctx, draft.playerSeatIds[1])} is the ${charName(draft.characterId)}.`;
    case 'number':
      return parts.number ? parts.number(draft.number) : String(draft.number);
    case 'character':
      return parts.character ? parts.character(draft) : `${nameOf(ctx, draft.playerSeatId ?? ctx.picks[0])} is the ${charName(draft.characterId)}.`;
    case 'grimoire':
      return grimoireLines(ctx);
    default:
      return '';
  }
}
