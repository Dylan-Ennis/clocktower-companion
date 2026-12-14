/**
 * Who is poisoned tonight, whose ability works, and who is protected. Pure: built from the
 * dusk snapshot, tonight's submissions and the Storyteller's poison calls. The effects
 * themselves come from each character's module.
 */
import { getCharacter } from '@/lib/characters';
import { isHealthy } from '@/lib/characters/abilities/health';
import { moduleFor } from '@/lib/characters/abilities/registry';
import type { ActiveEffect, CharacterModule, NightState, SeatState } from '@/lib/characters/abilities/types';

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
  /**
   * Only poisoned seats appear: the character whose ability poisoned the seat, or
   * 'storyteller' for the Storyteller's own call.
   */
  poisonedBy: Record<string, string>;
  /** Every seat: not poisoned and not the Drunk. */
  worked: Record<string, boolean>;
  /** The Monk's target, only if the Monk's ability worked. */
  protectedSeatId: string | null;
  /** The Butler's choice, only if it worked. */
  masterSeatId: string | null;
  /** Who poisoned tonight (for status_effects.source), if their ability worked. */
  poisonerSeatId: string | null;
}

/** The character's module, or null for an id with none (so an odd action never throws). */
function moduleOrNull(characterId: string): CharacterModule | null {
  try { return moduleFor(characterId); } catch { return null; }
}

/**
 * Where a character acts in the night. The night number isn't known here, so this uses the
 * other-nights order, falling back to the first night's; actions with no order go last.
 */
function nightOrder(characterId: string): number {
  try {
    const c = getCharacter(characterId);
    return c.otherNightOrder ?? c.firstNightOrder ?? Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const stPoison = (seatId: string): ActiveEffect =>
  ({ seatId, effect: 'poisoned', sourceSeatId: null, sourceCharacterId: null, needsLiveSource: false });

/**
 * Walks tonight's dusk actions in night order. Each acting module with an automatic effect
 * (`resolveAuto`) adds its effects, but only if its seat is healthy when it acts.
 * @param overrides the ST's poisoned call per seat: true poisons, false clears even the
 *   Poisoner's choice, null or missing follows the Poisoner.
 */
export function nightFacts(seats: FactSeat[], actions: FactAction[], overrides: Record<string, boolean | null>): NightFacts {
  const state: NightState = {
    night: 0, // not known here; no automatic effect reads it
    seats: seats.map((s): SeatState => ({
      seatId: s.seatId,
      seatNumber: s.seatNumber,
      characterId: s.characterId,
      shownCharacterId: s.actingAs !== s.characterId ? s.actingAs : null,
      alignment: getCharacter(s.characterId).defaultAlignment,
      aliveAtDusk: s.aliveAtDusk,
    })),
    effects: [],
  };
  for (const [seatId, poisoned] of Object.entries(overrides)) {
    if (poisoned === true) state.effects.push(stPoison(seatId));
  }
  const cleared = new Set(Object.entries(overrides).filter(([, poisoned]) => poisoned === false).map(([seatId]) => seatId));

  let poisonerSeatId: string | null = null;
  const acted = new Set<string>();
  // Array sort is stable: actions at the same point keep their order.
  const ordered = [...actions].sort((a, b) => nightOrder(a.actingAs) - nightOrder(b.actingAs));
  for (const a of ordered) {
    // One seat acts as each character; only the first action for it counts.
    if (acted.has(a.actingAs)) continue;
    acted.add(a.actingAs);
    const resolveAuto = moduleOrNull(a.actingAs)?.resolveAuto;
    const actor = state.seats.find(s => s.seatId === a.seatId);
    if (!resolveAuto || !actor || !isHealthy(actor, state.effects)) continue;
    const made = resolveAuto({ seatId: a.seatId, actingAs: a.actingAs, targetSeatIds: a.targetSeatIds }, state);
    // The poison that ends with its source is the Poisoner's: they poisoned tonight, even if the ST clears the target.
    poisonerSeatId ??= made.find(e => e.effect === 'poisoned' && e.needsLiveSource)?.sourceSeatId ?? null;
    state.effects.push(...made.filter(e => !(e.effect === 'poisoned' && cleared.has(e.seatId))));
  }

  const poisonedBy: NightFacts['poisonedBy'] = {};
  for (const e of state.effects) {
    if (e.effect === 'poisoned') poisonedBy[e.seatId] = e.sourceSeatId === null ? 'storyteller' : (e.sourceCharacterId ?? 'storyteller');
  }
  const worked: Record<string, boolean> = {};
  for (const s of state.seats) worked[s.seatId] = isHealthy(s, state.effects);
  const targetOf = (effect: ActiveEffect['effect']) => state.effects.find(e => e.effect === effect)?.seatId ?? null;

  return {
    poisonedBy,
    worked,
    protectedSeatId: targetOf('protected'),
    masterSeatId: targetOf('master'),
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
): { poisonedBy: string | null; worked: boolean } {
  const by = facts.poisonedBy[seat.seatId] ?? null;
  const byAbility = by !== null && by !== 'storyteller';
  if (byAbility && poisonerGone && afterDemon) return { poisonedBy: null, worked: isHealthy(seat, []) };
  return { poisonedBy: by, worked: facts.worked[seat.seatId] ?? false };
}
