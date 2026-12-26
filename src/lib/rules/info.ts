/**
 * Info for the Storyteller to send: the true answer as a suggestion, whether a sent answer is
 * true, and the sentence the player reads. Pure. Each info character's module holds its own
 * rules (its `info` hooks); this file finds the module and asks it. Shared helpers live in
 * `infoHelpers.ts`.
 */
import { moduleFor } from '@/lib/characters/abilities/registry';
import type { ActiveEffect, InfoHooks } from '@/lib/characters/abilities/types';
import { checkDraft, renderDemonInfo, renderDraft, teamOf } from '@/lib/rules/infoHelpers';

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
  /** Killed by execution in the day before this night (Undertaker). */
  executedSeatId: string | null;
  /** Poisoned tonight (shown in the Spy's grimoire). */
  poisonedSeatIds: string[];
  bluffs: string[];
  /** Tonight's Monk protection and Butler master, for the Spy's grimoire. */
  protectedSeatId?: string | null;
  masterSeatId?: string | null;
  /** The night number (1 for 'N1'): some info is given on the first night only. */
  night: number;
  /** The receiver regained their starting information in a confirmed revival this night. */
  startsKnowingAgain?: boolean;
  /** Game id and phase. Add the seat id and pass it to `seededPick` for a suggestion that never changes on reload. */
  seed: string;
  /**
   * Seats that woke tonight because of their own ability, before the receiver's step: they had a real
   * night prompt, a triggered one, or info from their own character's `info` hook. Minion and Demon
   * info and any wake caused by another seat's ability do not count, nor does an exorcised seat.
   */
  wokeTonightSeatIds: string[];
  /** The effects in play as the night stands so far (who is drunk or poisoned, the exorcised). */
  effects: ActiveEffect[];
}

export type InfoDraft =
  | { type: 'two_players_one_character'; playerSeatIds: [string, string]; characterId: string }
  | { type: 'number'; number: number }
  | { type: 'character'; characterId: string; playerSeatId?: string }
  | { type: 'characters'; characterIds: string[] }
  | { type: 'players'; playerSeatIds: string[]; characterId?: string }
  | { type: 'minion_info' }
  /** The Demon's info. With `minionSeatIds` and `bluffIds` they are shown instead of the real ones (the Lunatic's). */
  | { type: 'demon_info'; minionSeatIds?: string[]; bluffIds?: string[] }
  | { type: 'grimoire'; playerSeatIds?: string[]; characterIds?: string[] };

/** The id of a character whose module has info hooks. */
export type InfoKind = string;

/** The character's info hooks, or null (no module, or a module without info). */
function hooksFor(kind: string): InfoHooks | null {
  try { return moduleFor(kind).info ?? null; } catch { return null; }
}

/** The character id when that character gets info from the Storyteller at night, else null. */
export function infoKindFor(actingAs: string): InfoKind | null {
  const hooks = hooksFor(actingAs);
  return hooks && !hooks.atStart ? actingAs : null;
}

/** The character id when that character gets its info at Start, with its role card (the Lunatic), else null. */
export function startInfoKindFor(characterId: string): InfoKind | null {
  return hooksFor(characterId)?.atStart ? characterId : null;
}

/** Whether this character has info on this night (the Grandmother's is the first night's only). */
export function infoGivenOnNight(kind: InfoKind, night: number): boolean {
  const hooks = hooksFor(kind);
  return !!hooks && !(hooks.firstNightOnly && night !== 1);
}

/** The true answer, or null when there's nothing to suggest yet. */
export function suggestInfo(kind: InfoKind, ctx: InfoContext): InfoDraft | null {
  return hooksFor(kind)?.suggest(ctx) ?? null;
}

/** Whether the info is true against the real grimoire, and whether a Spy or Recluse could change that. */
export function checkInfo(kind: InfoKind, draft: InfoDraft, ctx: InfoContext): { truth: 'true' | 'false' | 'n_a'; involvesRegistration: boolean } {
  const hooks = hooksFor(kind);
  return hooks ? hooks.check(draft, ctx) : checkDraft(draft, ctx);
}

export function validDraft(kind: InfoKind, draft: InfoDraft, ctx: InfoContext): boolean {
  return hooksFor(kind)?.valid(draft, ctx) ?? false;
}

/** A word for the Storyteller when no answer can be the truth, or null. */
export function infoNote(kind: InfoKind, ctx: InfoContext): string | null {
  return hooksFor(kind)?.note?.(ctx) ?? null;
}

/** The effects this info brings with it (none for most). */
export function infoSentEffects(kind: InfoKind, draft: InfoDraft, ctx: InfoContext): ActiveEffect[] {
  return hooksFor(kind)?.onSent?.(draft, ctx) ?? [];
}

/** Whether this character's info brings effects with it. */
export function infoHasEffects(kind: InfoKind): boolean {
  return !!hooksFor(kind)?.onSent;
}

/** The exact sentence the player reads. */
export function renderInfo(kind: InfoKind | 'minion_info' | 'demon_info', draft: InfoDraft, ctx: InfoContext): string {
  if (kind === 'minion_info' && draft.type === 'minion_info') {
    const demon = ctx.seats.find(s => teamOf(s) === 'demon');
    const others = ctx.seats.filter(s => teamOf(s) === 'minion' && s.seatId !== ctx.receiverSeatId);
    return `Your Demon is ${demon?.name ?? '?'}.${others.length ? ` Your fellow Minions: ${others.map(s => s.name).join(', ')}.` : ''}`;
  }
  if (kind === 'demon_info' && draft.type === 'demon_info') return renderDemonInfo(draft, ctx);
  const hooks = hooksFor(kind);
  return hooks ? hooks.render(draft, ctx) : renderDraft(draft, ctx);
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
