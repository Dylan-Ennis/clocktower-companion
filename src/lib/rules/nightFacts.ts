/**
 * Who is poisoned tonight, whose ability works, and who is protected. Pure: built from the
 * dusk snapshot, tonight's submissions and the Storyteller's poison calls.
 */

export interface FactSeat {
  seatId: string;
  seatNumber: number;
  /** The seat's real character at dusk. */
  characterId: string;
  /** The character it acts as (the Drunk acts as their shown Townsfolk). */
  actingAs: string;
  aliveAtDusk: boolean;
}

export interface FactAction {
  seatId: string;
  actingAs: string;
  targetSeatIds: string[];
}

export interface NightFacts {
  /** Only poisoned seats appear. */
  poisonedBy: Record<string, 'poisoner' | 'storyteller'>;
  /** Every seat: not poisoned and not the Drunk. */
  worked: Record<string, boolean>;
  /** The Monk's target, only if the Monk's ability worked. */
  protectedSeatId: string | null;
  /** The Butler's choice, only if it worked. */
  masterSeatId: string | null;
  /** Who poisoned tonight (for status_effects.source), if their ability worked. */
  poisonerSeatId: string | null;
}

/**
 * @param overrides the ST's poisoned call per seat: true poisons, false clears even the
 *   Poisoner's choice, null or missing follows the Poisoner.
 */
export function nightFacts(seats: FactSeat[], actions: FactAction[], overrides: Record<string, boolean | null>): NightFacts {
  const poisonedBy: NightFacts['poisonedBy'] = {};
  for (const [seatId, poisoned] of Object.entries(overrides)) {
    if (poisoned === true) poisonedBy[seatId] = 'storyteller';
  }

  // The Poisoner acts first; only the ST can stop them.
  const poisonerAction = actions.find(a => a.actingAs === 'poisoner');
  let poisonerSeatId: string | null = null;
  if (poisonerAction && !poisonedBy[poisonerAction.seatId]) {
    poisonerSeatId = poisonerAction.seatId;
    const target = poisonerAction.targetSeatIds[0];
    if (target) poisonedBy[target] = 'poisoner';
  }
  for (const [seatId, poisoned] of Object.entries(overrides)) {
    if (poisoned === false) delete poisonedBy[seatId];
  }

  const worked: Record<string, boolean> = {};
  for (const s of seats) worked[s.seatId] = !poisonedBy[s.seatId] && s.characterId !== 'drunk';

  const targetIfWorked = (actingAs: string) => {
    const a = actions.find(x => x.actingAs === actingAs);
    return a && worked[a.seatId] ? (a.targetSeatIds[0] ?? null) : null;
  };

  return {
    poisonedBy,
    worked,
    protectedSeatId: targetIfWorked('monk'),
    masterSeatId: targetIfWorked('butler'),
    poisonerSeatId,
  };
}

/**
 * How a seat stood when it acted. The Poisoner's poison lasts only while a Poisoner is in
 * play, so once the Poisoner is gone (dead, or no longer the Poisoner) it no longer counts for
 * characters that act after the Demon. Characters that acted before the Demon were still
 * poisoned when they acted. The Storyteller's own poison call never ends this way.
 * @param afterDemon whether this seat's character acts after the Demon in the night order
 */
export function standingWhenActed(
  facts: NightFacts, seat: { seatId: string; characterId: string }, afterDemon: boolean, poisonerGone: boolean,
): { poisonedBy: 'poisoner' | 'storyteller' | null; worked: boolean } {
  const by = facts.poisonedBy[seat.seatId] ?? null;
  if (by === 'poisoner' && poisonerGone && afterDemon) return { poisonedBy: null, worked: seat.characterId !== 'drunk' };
  return { poisonedBy: by, worked: facts.worked[seat.seatId] ?? false };
}
