/**
 * Whether a planned death lands: who stops it, whether the Storyteller may move it to someone
 * else, and who takes over when the Demon dies. Character modules may import this file: like
 * health.ts it never imports the registry (the registry imports the modules), so the registry
 * hands it the hook lookup instead.
 */
import { getCharacter } from '@/lib/characters';
import { effectCounts, isHealthy } from './health';
import type { ActiveEffect, CharacterModule, DeathAnswer, NightState, PlannedDeath, SeatState } from './types';

type DeathHooks = Pick<CharacterModule, 'blocksDeath' | 'preventsDeath' | 'onDemonDeath'>;

let hooksOf: ((characterId: string) => DeathHooks | undefined) | null = null;

/** Called once by the ability registry, so the functions below can read each module's death hooks. */
export function setDeathHooksLookup(lookup: (characterId: string) => DeathHooks | undefined): void {
  hooksOf = lookup;
}

function hooks(characterId: string): DeathHooks | undefined {
  if (!hooksOf) throw new Error('The ability registry has not been loaded');
  return hooksOf(characterId);
}

/** Whether the Demon causes this death, its own included: what the Monk's protection stops. */
export function isDemonDeath(death: PlannedDeath): boolean {
  return death.cause === 'demon_kill' || death.cause === 'starpass_self_kill';
}

/** Whether an effect on the dying seat stops this death, as its source character says. The Storyteller's own protection works like the Monk's. */
function effectBlocks(e: ActiveEffect, death: PlannedDeath): boolean {
  if (e.sourceCharacterId === null) return e.effect === 'protected' && isDemonDeath(death);
  return hooks(e.sourceCharacterId)?.blocksDeath?.(e, death) ?? false;
}

function hookAnswers(death: PlannedDeath, state: NightState): { seat: SeatState; answer: DeathAnswer }[] {
  const answers: { seat: SeatState; answer: DeathAnswer }[] = [];
  for (const seat of state.seats) {
    const answer = hooks(seat.characterId)?.preventsDeath?.(death, seat, state) ?? null;
    if (answer) answers.push({ seat, answer });
  }
  return answers;
}

export interface DeathOutcome {
  lands: boolean;
  /** The character whose ability stopped it ('storyteller' for the Storyteller's own protection). Null if it lands, or if the seat is already dead. */
  blockedBy: string | null;
  /** What the stopped death leaves behind: the Fool's ability is used. Part of the result the Storyteller confirms. */
  extraEffects: ActiveEffect[];
}

/**
 * The one check every death goes through, by night and by day: does it land, and if not, who
 * stopped it. `state` is the moment just before the death, its effects the ones that still hold.
 * Effects on the seat come first, then abilities that always prevent, and abilities that work only
 * once come last, so they are never spent when something else already saved the player.
 */
export function deathOutcome(death: PlannedDeath, state: NightState): DeathOutcome {
  const stopped = (blockedBy: string | null, extraEffects: ActiveEffect[] = []): DeathOutcome => ({ lands: false, blockedBy, extraEffects });
  // The dead may be chosen, but they don't die again.
  if (!state.seats.find(s => s.seatId === death.seatId)?.alive) return stopped(null);
  if (!death.unstoppable) {
    const shield = state.effects.find(e => e.seatId === death.seatId && effectCounts(e, state.effects) && effectBlocks(e, death));
    if (shield) return stopped(shield.sourceCharacterId ?? 'storyteller');
    const answers = hookAnswers(death, state);
    const always = answers.find(a => a.answer === 'prevented');
    if (always) return stopped(always.seat.characterId);
    const once = answers.find(a => a.answer === 'prevented_once')?.seat;
    if (once) {
      return stopped(once.characterId, [{
        seatId: once.seatId, effect: 'used', sourceSeatId: once.seatId, sourceCharacterId: once.characterId, needsLiveSource: false, endsPhase: null,
      }]);
    }
  }
  return { lands: true, blockedBy: null, extraEffects: [] };
}

/** The character whose ability stops this death, or null: `deathOutcome` when only that matters. */
export function deathBlockedBy(death: PlannedDeath, state: NightState): string | null {
  return deathOutcome(death, state).blockedBy;
}

/** Whether the Storyteller may make someone else die instead (the Mayor). */
export function deathRedirectAllowed(death: PlannedDeath, state: NightState): boolean {
  return !death.unstoppable && hookAnswers(death, state).some(a => a.answer === 'redirect_allowed');
}

/**
 * The character this seat becomes when the Demon dies (the Scarlet Woman becomes that Demon),
 * or null when it does not take over.
 */
export function takesOverFromDemon(seat: SeatState, deadDemon: SeatState, aliveBeforeDeath: number, healthy: boolean): string | null {
  return hooks(seat.characterId)?.onDemonDeath?.(seat, aliveBeforeDeath, healthy, deadDemon)?.becomesCharacterId ?? null;
}

/**
 * Who becomes the Demon when this Demon kills themself: a living Minion whose ability takes over
 * (the Scarlet Woman, alive, healthy and with 5 or more alive at dusk), otherwise the first living
 * Minion by seat number. Null when no Minion is alive.
 */
export function starpassTo(state: NightState, demonSeatId: string): string | null {
  const alive = state.seats.filter(s => s.aliveAtDusk);
  const demon = state.seats.find(s => s.seatId === demonSeatId);
  const minions = alive
    .filter(s => s.seatId !== demonSeatId && getCharacter(s.characterId).team === 'minion')
    .sort((a, b) => a.seatNumber - b.seatNumber);
  const takesOver = demon && minions.find(s => takesOverFromDemon(s, demon, alive.length, isHealthy(s, state.effects)) !== null);
  return (takesOver ?? minions[0])?.seatId ?? null;
}
