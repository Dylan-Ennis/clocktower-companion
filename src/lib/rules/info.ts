/**
 * Info for the Storyteller to send: the true answer as a suggestion, whether a sent answer is
 * true, and the sentence the player reads. Pure, and written per character (spec: "the
 * automatic true/false info check ... are written per character").
 */
import { getCharacter, type Team } from '@/lib/characters';

export interface InfoSeat {
  seatId: string;
  seatNumber: number;
  name: string;
  /** The real character. */
  characterId: string;
  /** Alive right now (at dawn the Empath reads who is alive after the kill). */
  aliveNow: boolean;
  drunkShownCharacterId: string | null;
  /** The seat's side now (from seats.current_alignment); defaults to the character's usual side. */
  alignment?: 'good' | 'evil';
}

export interface InfoContext {
  /** Every seat, in seat order. */
  seats: InfoSeat[];
  receiverSeatId: string;
  redHerringSeatId: string | null;
  /** The receiver's own submission tonight (Fortune Teller, Ravenkeeper). */
  picks: string[];
  /** Executed in the day before this night (Undertaker). */
  executedSeatId: string | null;
  /** Poisoned tonight (shown in the Spy's grimoire). */
  poisonedSeatIds: string[];
  bluffs: string[];
  /** Tonight's Monk protection and Butler master, for the Spy's grimoire. */
  protectedSeatId?: string | null;
  masterSeatId?: string | null;
}

export type InfoDraft =
  | { type: 'two_players_one_character'; playerSeatIds: [string, string]; characterId: string }
  | { type: 'number'; number: number }
  | { type: 'character'; characterId: string; playerSeatId?: string }
  | { type: 'minion_info' }
  | { type: 'demon_info' }
  | { type: 'grimoire' };

export type InfoKind =
  | 'washerwoman' | 'librarian' | 'investigator' | 'chef' | 'empath' | 'fortuneteller' | 'undertaker' | 'ravenkeeper' | 'spy';

const KINDS: readonly InfoKind[] = ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'undertaker', 'ravenkeeper', 'spy'];
const PAIR_TEAM: Partial<Record<InfoKind, Team>> = { washerwoman: 'townsfolk', librarian: 'outsider', investigator: 'minion' };

export function infoKindFor(actingAs: string): InfoKind | null {
  return (KINDS as readonly string[]).includes(actingAs) ? (actingAs as InfoKind) : null;
}

// ---------------------------------------------------------------- helpers

const charOf = (id: string) => {
  try { return getCharacter(id); } catch { return null; }
};
const isEvil = (s: InfoSeat) => (s.alignment ?? getCharacter(s.characterId).defaultAlignment) === 'evil';
const teamOf = (s: InfoSeat) => getCharacter(s.characterId).team;
const registers = (s: InfoSeat | undefined) => !!s && (s.characterId === 'spy' || s.characterId === 'recluse');
const seatById = (ctx: InfoContext, id: string | null | undefined) => ctx.seats.find(s => s.seatId === id);
const nameOf = (ctx: InfoContext, id: string | null | undefined) => seatById(ctx, id)?.name ?? '?';
const listNames = (names: string[]) => names.join(', ');

/** The nearest living seat in each direction around the circle (not the receiver). */
function livingNeighbours(ctx: InfoContext): InfoSeat[] {
  const n = ctx.seats.length;
  const at = ctx.seats.findIndex(s => s.seatId === ctx.receiverSeatId);
  const found: InfoSeat[] = [];
  for (const step of [-1, 1]) {
    for (let k = 1; k < n; k++) {
      const s = ctx.seats[(((at + step * k) % n) + n) % n];
      if (s.aliveNow) {
        if (!found.includes(s)) found.push(s);
        break;
      }
    }
  }
  return found;
}

/** Adjacent pairs around the whole circle where both are evil (dead players count). */
function evilPairs(ctx: InfoContext): number {
  const n = ctx.seats.length;
  let pairs = 0;
  for (let i = 0; i < n; i++) if (isEvil(ctx.seats[i]) && isEvil(ctx.seats[(i + 1) % n])) pairs++;
  return pairs;
}

const ftYes = (ctx: InfoContext) =>
  ctx.picks.some(id => {
    const s = seatById(ctx, id);
    return !!s && (teamOf(s) === 'demon' || s.seatId === ctx.redHerringSeatId);
  });

// ---------------------------------------------------------------- suggestions

/** The true answer, or null when there's nothing to suggest yet. */
export function suggestInfo(kind: InfoKind, ctx: InfoContext): InfoDraft | null {
  const team = PAIR_TEAM[kind];
  if (team) {
    const others = ctx.seats.filter(s => s.seatId !== ctx.receiverSeatId);
    const hit = others.find(s => teamOf(s) === team);
    if (!hit) return kind === 'librarian' ? { type: 'number', number: 0 } : null;
    const at = others.indexOf(hit);
    const partner = [...others.slice(at + 1), ...others.slice(0, at)][0];
    if (!partner) return null;
    return { type: 'two_players_one_character', playerSeatIds: [hit.seatId, partner.seatId], characterId: hit.characterId };
  }
  switch (kind) {
    case 'chef': return { type: 'number', number: evilPairs(ctx) };
    case 'empath': return { type: 'number', number: livingNeighbours(ctx).filter(isEvil).length };
    case 'fortuneteller': return ctx.picks.length === 2 ? { type: 'number', number: ftYes(ctx) ? 1 : 0 } : null;
    case 'undertaker': {
      const s = seatById(ctx, ctx.executedSeatId);
      return s ? { type: 'character', characterId: s.characterId, playerSeatId: s.seatId } : null;
    }
    case 'ravenkeeper': {
      const s = seatById(ctx, ctx.picks[0]);
      return s ? { type: 'character', characterId: s.characterId, playerSeatId: s.seatId } : null;
    }
    case 'spy': return { type: 'grimoire' };
    default: return null;
  }
}

// ---------------------------------------------------------------- truth

/** Whether the info is true against the real grimoire, and whether a Spy or Recluse could change that. */
export function checkInfo(kind: InfoKind, draft: InfoDraft, ctx: InfoContext): { truth: 'true' | 'false' | 'n_a'; involvesRegistration: boolean } {
  const result = (truth: boolean, involved: (InfoSeat | undefined)[]) =>
    ({ truth: truth ? 'true' : 'false', involvesRegistration: involved.some(registers) }) as const;
  switch (draft.type) {
    case 'two_players_one_character': {
      const two = draft.playerSeatIds.map(id => seatById(ctx, id));
      return result(two.some(s => s?.characterId === draft.characterId), two);
    }
    case 'number': {
      if (kind === 'librarian') return result(draft.number === 0 && !ctx.seats.some(s => teamOf(s) === 'outsider'), ctx.seats.filter(s => teamOf(s) === 'outsider'));
      if (kind === 'chef') return result(draft.number === evilPairs(ctx), ctx.seats);
      if (kind === 'empath') {
        const near = livingNeighbours(ctx);
        return result(draft.number === near.filter(isEvil).length, near);
      }
      if (kind === 'fortuneteller') return result(draft.number === (ftYes(ctx) ? 1 : 0), ctx.picks.map(id => seatById(ctx, id)));
      return { truth: 'n_a', involvesRegistration: false };
    }
    case 'character': {
      const s = seatById(ctx, kind === 'undertaker' ? ctx.executedSeatId : (draft.playerSeatId ?? ctx.picks[0]));
      return result(!!s && s.characterId === draft.characterId, [s]);
    }
    default:
      return { truth: 'n_a', involvesRegistration: false };
  }
}

// ---------------------------------------------------------------- shape checks

export function validDraft(kind: InfoKind, draft: InfoDraft, ctx: InfoContext): boolean {
  const inGame = (id: unknown) => typeof id === 'string' && ctx.seats.some(s => s.seatId === id);
  const wholeIn = (n: unknown, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
  const team = PAIR_TEAM[kind];
  if (team) {
    if (kind === 'librarian' && draft.type === 'number') return draft.number === 0;
    if (draft.type !== 'two_players_one_character') return false;
    const [a, b] = draft.playerSeatIds ?? [];
    return inGame(a) && inGame(b) && a !== b && charOf(draft.characterId)?.team === team;
  }
  switch (kind) {
    case 'chef': return draft.type === 'number' && wholeIn(draft.number, 15);
    case 'empath': return draft.type === 'number' && wholeIn(draft.number, 2);
    case 'fortuneteller': return draft.type === 'number' && wholeIn(draft.number, 1);
    case 'undertaker':
    case 'ravenkeeper':
      return draft.type === 'character' && !!charOf(draft.characterId) && (draft.playerSeatId === undefined || inGame(draft.playerSeatId));
    case 'spy': return draft.type === 'grimoire';
    default: return false;
  }
}

// ---------------------------------------------------------------- sentences

const charName = (id: string) => getCharacter(id).name;

/** The exact sentence the player reads. */
export function renderInfo(kind: InfoKind | 'minion_info' | 'demon_info', draft: InfoDraft, ctx: InfoContext): string {
  if (kind === 'minion_info') {
    const demon = ctx.seats.find(s => teamOf(s) === 'demon');
    const others = ctx.seats.filter(s => teamOf(s) === 'minion' && s.seatId !== ctx.receiverSeatId);
    return `Your Demon is ${demon?.name ?? '?'}.${others.length ? ` Your fellow Minions: ${listNames(others.map(s => s.name))}.` : ''}`;
  }
  if (kind === 'demon_info') {
    const minions = ctx.seats.filter(s => teamOf(s) === 'minion');
    const bluffs = ctx.bluffs.length ? ` Three characters not in play: ${listNames(ctx.bluffs.map(charName))}.` : '';
    return `Your Minions: ${listNames(minions.map(s => s.name))}.${bluffs}`;
  }
  switch (draft.type) {
    case 'two_players_one_character':
      return `One of ${nameOf(ctx, draft.playerSeatIds[0])} or ${nameOf(ctx, draft.playerSeatIds[1])} is the ${charName(draft.characterId)}.`;
    case 'number': {
      const n = draft.number;
      if (kind === 'librarian') return 'There are no Outsiders in play.';
      if (kind === 'chef') return n === 1 ? 'There is 1 pair of evil players sitting next to each other.' : `There are ${n} pairs of evil players sitting next to each other.`;
      if (kind === 'empath') return `${n} of your living neighbours ${n === 1 ? 'is' : 'are'} evil.`;
      if (kind === 'fortuneteller') return n === 1 ? 'Yes: one of them is the Demon.' : 'No: neither of them is the Demon.';
      return String(n);
    }
    case 'character':
      if (kind === 'undertaker') return `The player executed today was the ${charName(draft.characterId)}.`;
      return `${nameOf(ctx, draft.playerSeatId ?? ctx.picks[0])} is the ${charName(draft.characterId)}.`;
    case 'grimoire':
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
    default:
      return '';
  }
}

// ---------------------------------------------------------------- the Ravenkeeper preset

/** Set by the ST before the Ravenkeeper picks. bySeat already applies Spy → Recluse → backup precedence. */
export interface RavenPreset {
  default: 'correct' | string;
  bySeat: Record<string, string>;
}

/** Whether two presets say the same thing (the database stores keys in its own order). */
export function samePreset(a: RavenPreset | null, b: RavenPreset | null): boolean {
  if (!a || !b) return false;
  const norm = (p: RavenPreset) => JSON.stringify([p.default, Object.entries(p.bySeat).sort(([x], [y]) => x.localeCompare(y))]);
  return norm(a) === norm(b);
}

/** The character the Ravenkeeper is shown for their pick. */
export function resolveRaven(preset: RavenPreset | null, pickSeatId: string, seats: InfoSeat[]): string {
  const real = seats.find(s => s.seatId === pickSeatId)?.characterId ?? '';
  if (!preset) return real;
  return preset.bySeat[pickSeatId] ?? (preset.default === 'correct' ? real : preset.default);
}
