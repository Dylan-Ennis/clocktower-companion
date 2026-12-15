/**
 * The night as it stands before any one of its steps: who is alive, who holds which character,
 * and which effects hold. Pure. It reads the modules through the registry, so no character module
 * may import this file at runtime (types are fine).
 */
import { storytellerPoison } from './effects';
import { effectCounts, isHealthy, liveEffects } from './health';
import { moduleOrNull } from './registry';
import type { ActionInput, ActiveEffect, EffectKind, NightState, Resolution, SeatState } from './types';

/** One character's place in tonight's order. */
export interface NightStep {
  seatId: string;
  /** The character whose ability the seat uses (the Drunk's shown Townsfolk). */
  actingAs: string;
  order: number;
  /** What the player chose, or null. */
  action: ActionInput | null;
  /** What the Storyteller confirmed for this step, or null. */
  confirmed: Resolution | null;
}

/**
 * What an effect of this kind needs from its source, as the source character's module says: its
 * automatic effect first, then its `effectTraits`. With no source character, nothing.
 */
export function sourceNeeds(characterId: string | null, effect: EffectKind): { needsLiveSource: boolean; needsHealthySource: boolean } {
  const source = characterId === null ? null : moduleOrNull(characterId);
  const traits = source?.effectTraits?.[effect];
  const auto = source?.autoEffect?.effect === effect ? source.autoEffect : undefined;
  return {
    needsLiveSource: auto?.needsLiveSource ?? traits?.needsLiveSource ?? false,
    needsHealthySource: traits?.needsHealthySource ?? false,
  };
}

/**
 * The night before step `beforeIndex` (pass `steps.length` for the end of the night).
 *
 * It starts from the seats as they were at dusk and the effects made before tonight, then walks
 * the earlier steps in the order given (night order). Each adds its character's automatic effect
 * if the seat is healthy at that point, then everything the Storyteller confirmed for it.
 *
 * The effects returned are those whose source is still there at that point. One that needs a
 * healthy source stays in the list: `isHealthy` and `effectCounts` decide whether it counts.
 * @param input.carried effects made before tonight that are still active. Tonight's own effects
 *   come from the steps, so leave those out.
 * @param input.overrides the ST's poisoned call per seat: true poisons, false clears any poison
 *   on the seat, null or missing leaves it to the characters.
 */
export function buildNightState(
  input: { night: number; seats: SeatState[]; carried: ActiveEffect[]; overrides: Record<string, boolean | null>; steps: NightStep[] },
  beforeIndex: number,
): NightState {
  const { night, overrides } = input;
  let seats = input.seats;
  let effects: ActiveEffect[] = [];

  const add = (made: ActiveEffect[]) => {
    const kept = made.filter(e => !(e.effect === 'poisoned' && overrides[e.seatId] === false));
    // A character's poison takes the place of the Storyteller's call on the same seat, as in
    // nightFacts: the character is named as the source, and the poison ends with them.
    const poisoned = new Set(kept.filter(e => e.effect === 'poisoned').map(e => e.seatId));
    effects = [...effects.filter(e => !(e.effect === 'poisoned' && e.sourceSeatId === null && poisoned.has(e.seatId))), ...kept];
  };
  const change = (seatId: string, to: Partial<SeatState>) => {
    seats = seats.map(s => (s.seatId === seatId ? { ...s, ...to } : s));
  };
  const now = (): NightState => ({ night, seats, effects: liveEffects(effects, seats) });

  add(input.carried);
  add(Object.keys(overrides).filter(seatId => overrides[seatId] === true).map(storytellerPoison));

  for (const { seatId, actingAs, action, confirmed } of input.steps.slice(0, beforeIndex)) {
    const resolveAuto = moduleOrNull(actingAs)?.resolveAuto;
    if (action && resolveAuto) {
      const state = now();
      const actor = state.seats.find(s => s.seatId === seatId);
      if (actor && isHealthy(actor, state.effects)) add(resolveAuto(action, state).map(withSourceNeeds));
    }
    if (confirmed) {
      add(confirmed.effects.map(withSourceNeeds));
      for (const d of confirmed.deaths) change(d.seatId, { alive: false });
      for (const c of confirmed.roleChanges) change(c.seatId, { characterId: c.toCharacterId, alignment: c.toAlignment });
      for (const r of confirmed.revivals) change(r.seatId, { alive: true });
    }
  }
  return now();
}

const withSourceNeeds = (e: ActiveEffect): ActiveEffect => ({ ...e, ...sourceNeeds(e.sourceCharacterId, e.effect) });

/**
 * How a seat stands in this state: what poisons it (the character, or 'storyteller' for the
 * Storyteller's own call), and whether its ability works.
 */
export function standingAt(state: NightState, seatId: string): { poisonedBy: string | null; worked: boolean } {
  const seat = state.seats.find(s => s.seatId === seatId);
  if (!seat) return { poisonedBy: null, worked: false };
  const poison = state.effects.filter(e => e.seatId === seatId && e.effect === 'poisoned' && effectCounts(e, state.effects)).at(-1);
  return { poisonedBy: poison ? (poison.sourceCharacterId ?? 'storyteller') : null, worked: isHealthy(seat, state.effects) };
}
