/**
 * Whether a planned death lands: who stops it, whether the Storyteller may move it to someone
 * else, and who takes over when the Demon dies. Character modules may import this file: like
 * health.ts it never imports the registry (the registry imports the modules), so the registry
 * hands it the hook lookup instead.
 */
import { getCharacter } from '@/lib/characters';
import { isHealthy } from './health';
import type { CharacterModule, NightState, PlannedDeath, SeatState } from './types';

type DeathHooks = Pick<CharacterModule, 'preventsDeath' | 'onDemonDeath'>;

let hooksOf: ((characterId: string) => DeathHooks | undefined) | null = null;

/** Called once by the ability registry, so the functions below can read each module's death hooks. */
export function setDeathHooksLookup(lookup: (characterId: string) => DeathHooks | undefined): void {
  hooksOf = lookup;
}

function hooks(characterId: string): DeathHooks | undefined {
  if (!hooksOf) throw new Error('The ability registry has not been loaded');
  return hooksOf(characterId);
}

/** Deaths the Demon causes, which a `protected` effect stops. */
const DEMON_CAUSES: readonly PlannedDeath['cause'][] = ['demon_kill', 'starpass_self_kill'];

function hookAnswers(death: PlannedDeath, state: NightState): { seat: SeatState; answer: 'prevented' | 'redirect_allowed' }[] {
  const answers: { seat: SeatState; answer: 'prevented' | 'redirect_allowed' }[] = [];
  for (const seat of state.seats) {
    const answer = hooks(seat.characterId)?.preventsDeath?.(death, seat, state) ?? null;
    if (answer) answers.push({ seat, answer });
  }
  return answers;
}

/**
 * The character whose ability stops this death, or null if it lands. A `protected` effect on
 * the dying seat (the Monk's) stops any death the Demon causes, the Demon's own included; then
 * every seat's `preventsDeath` hook is asked (the Soldier stops a Demon kill on themself).
 */
export function deathBlockedBy(death: PlannedDeath, state: NightState): string | null {
  if (DEMON_CAUSES.includes(death.cause)) {
    const shield = state.effects.find(e => e.seatId === death.seatId && e.effect === 'protected');
    if (shield) return shield.sourceCharacterId ?? 'storyteller';
  }
  return hookAnswers(death, state).find(a => a.answer === 'prevented')?.seat.characterId ?? null;
}

/** Whether the Storyteller may make someone else die instead (the Mayor). */
export function deathRedirectAllowed(death: PlannedDeath, state: NightState): boolean {
  return hookAnswers(death, state).some(a => a.answer === 'redirect_allowed');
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
