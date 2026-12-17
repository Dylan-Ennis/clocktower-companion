import { deathOutcome } from './deaths';
import { isHealthy, liveEffects } from './health';
import { moduleOrNull } from './registry';
import type { ActiveEffect, SeatState } from './types';

interface ExecutionResult {
  /** Whether to record a death. A death that only seems to happen is recorded too. */
  dies: boolean;
  blockedBy: string | null;
  needsChoice: 'survives' | null;
  effects: ActiveEffect[];
  extraDay: boolean;
}

/** Judges an execution with today's effects and the Storyteller's choice, if the rules offer one. */
export function executionResult(
  seats: SeatState[], executedSeatId: string, effects: ActiveEffect[], phase: string, survives?: boolean,
): ExecutionResult {
  const executed = seats.find(s => s.seatId === executedSeatId);
  if (!executed?.alive) return { dies: false, blockedBy: null, needsChoice: null, effects: [], extraDay: false };

  const active = liveEffects(effects, seats);
  const outcome = deathOutcome(
    { seatId: executedSeatId, cause: 'execution', sourceCharacterId: '', sourceSeatId: null },
    { seats, effects: active, night: Number(phase.slice(1)) },
  );
  const reallyDies = outcome.lands && !outcome.onlySeems;
  const reactions = seats.flatMap(holder => {
    const hook = moduleOrNull(holder.characterId)?.onExecution;
    const answer = hook?.(executed, holder, isHealthy(holder, active), reallyDies, phase, seats);
    return answer ? [{ holder, answer }] : [];
  });

  const chooser = reactions.find(r => r.answer.stChoice === 'survives')?.holder;
  if (chooser && survives === true) {
    return { dies: false, blockedBy: chooser.characterId, needsChoice: 'survives', effects: [], extraDay: false };
  }
  return {
    dies: outcome.lands,
    blockedBy: outcome.blockedBy,
    needsChoice: chooser ? 'survives' : null,
    effects: [...outcome.extraEffects, ...reactions.flatMap(r => r.answer.effects ?? [])],
    extraDay: reactions.some(r => r.answer.extraDay),
  };
}
