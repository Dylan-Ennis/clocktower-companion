/**
 * The night as it stands before any one of its steps: who is alive, who holds which character,
 * and which effects hold. Pure. It reads the modules through the registry, so no character module
 * may import this file at runtime (types are fine).
 */
import { getCharacter } from '@/lib/characters';
import { realDeaths } from './deaths';
import { storytellerPoison } from './effects';
import { canUseAbility, effectCounts, isHealthy, liveEffects, reviveSeat } from './health';
import { moduleOrNull } from './registry';
import type { ActionInput, ActiveEffect, Condition, EffectKind, NightState, PlannedDeath, Resolution, RoleChange, SeatState } from './types';

/** One character's place in tonight's order. */
export interface NightStep {
  seatId: string;
  /** The character whose ability the seat uses (the Drunk's shown Townsfolk). */
  actingAs: string;
  repeat?: boolean;
  order: number;
  /** What the player chose, or null. */
  action: ActionInput | null;
  /** What the Storyteller confirmed for this step, or null. */
  confirmed: Resolution | null;
  /** An ability gained in this turn takes effect before the next character wakes. */
  gainedAbility?: string;
  /** Effects of the revived player's starting information, applied after revival and before any deaths in this step. */
  revivalEffects?: ActiveEffect[];
}

/** A whole night, as the builder reads it. */
export interface NightInput {
  night: number;
  /** Every seat as it was at dusk. */
  seats: SeatState[];
  /** Effects made before tonight that are still active. Tonight's own come from the steps, so leave those out. */
  carried: ActiveEffect[];
  /**
   * The ST's poisoned call per seat: true poisons, false clears any poison on the seat, null or
   * missing leaves it to the characters.
   */
  overrides: Record<string, boolean | null>;
  /** In night order. */
  steps: NightStep[];
  /** Handed on as they are to `NightState`. */
  seed?: string;
  lastNight?: NightState['lastNight'];
  today?: NightState['today'];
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

/** Ongoing effects follow the actual players even when they move, change roles, or die. */
export function effectsInPlay(effects: ActiveEffect[], seats: SeatState[], cleared?: ReadonlySet<string>): ActiveEffect[] {
  const ongoing = seats.flatMap(s => moduleOrNull(s.characterId)?.ongoingEffects?.(s, seats) ?? []);
  const current = liveEffects([...effects, ...ongoing.filter(e => e.effect !== 'poisoned' || !cleared?.has(e.seatId))], seats);
  for (const seat of seats) {
    const choice = seat.deathChoice;
    if (!choice?.targetSeatId || seat.alive || !isHealthy(seat, current)) continue;
    const source = seat.retainedBy ? seats.find(s => s.seatId === seat.retainedBy) : seat;
    if (!source || (seat.retainedBy && (!source.alive || cleared?.has(choice.targetSeatId)))) continue;
    current.push({
      seatId: choice.targetSeatId, effect: choice.effect, sourceSeatId: source.seatId, sourceCharacterId: source.characterId,
      needsLiveSource: !!seat.retainedBy, needsHealthySource: true,
    });
  }
  return current;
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
 */
export function buildNightState(input: NightInput, beforeIndex: number): NightState {
  return walkNight(input, beforeIndex).state;
}

/**
 * Every automatic effect tonight's steps made, each with the step that made it. What became of
 * the source afterwards does not matter: a Poisoner who died later still poisoned someone.
 */
export function automaticEffects<S extends NightStep>(input: NightInput & { steps: S[] }): { effect: ActiveEffect; step: S }[] {
  return walkNight(input, input.steps.length).automatic.map(a => ({ effect: a.effect, step: input.steps[a.index] }));
}

function walkNight(input: NightInput, beforeIndex: number): { state: NightState; automatic: { effect: ActiveEffect; index: number }[] } {
  const { night, overrides, seed, lastNight, today } = input;
  const poisonClearedSeatIds = new Set(Object.keys(overrides).filter(seatId => overrides[seatId] === false));
  let seats = input.seats;
  const deaths: PlannedDeath[] = [];
  const deathsBeforeRevival = new Map<string, number>();
  let effects: ActiveEffect[] = [];
  const automatic: { effect: ActiveEffect; index: number }[] = [];

  /** Adds effects, apart from poison on a seat the Storyteller called healthy. Returns the ones added. */
  const add = (made: ActiveEffect[]): ActiveEffect[] => {
    const kept = made.filter(e => !(e.effect === 'poisoned' && poisonClearedSeatIds.has(e.seatId)));
    effects = [...effects, ...kept];
    return kept;
  };
  /**
   * Automatic poison takes the place of the Storyteller's call on the same seat, as in nightFacts:
   * the character is named as the source, and the poison ends with them. Poison the Storyteller
   * confirms in a step never does.
   */
  const addAutomatic = (made: ActiveEffect[], index: number) => {
    const kept = add(made);
    const poisoned = new Set(kept.filter(e => e.effect === 'poisoned').map(e => e.seatId));
    effects = effects.filter(e => !(e.effect === 'poisoned' && e.sourceSeatId === null && poisoned.has(e.seatId)));
    automatic.push(...kept.map(effect => ({ effect, index })));
  };
  const change = (seatId: string, to: Partial<SeatState>) => {
    seats = seats.map(s => (s.seatId === seatId ? { ...s, ...to } : s));
  };
  const now = (): NightState => ({
    night, seats, effects: effectsInPlay(effects, seats, poisonClearedSeatIds), seed,
    ...(poisonClearedSeatIds.size ? { poisonClearedSeatIds } : {}),
    ...(lastNight ? { lastNight } : {}), ...(deaths.length ? { deaths: [...deaths] } : {}), ...(today ? { today } : {}),
    ...(deathsBeforeRevival.size ? { deathsBeforeRevival } : {}),
  });

  add(input.carried);
  add(Object.keys(overrides).filter(seatId => overrides[seatId] === true).map(storytellerPoison));

  for (const [index, { seatId, actingAs, action, confirmed, revivalEffects, gainedAbility }] of input.steps.slice(0, beforeIndex).entries()) {
    const resolveAuto = moduleOrNull(actingAs)?.resolveAuto;
    if (action && resolveAuto) {
      const state = now();
      const actor = state.seats.find(s => s.seatId === seatId);
      // As nightFacts: whoever poisoned the actor still spoils this choice if they died since.
      if (actor && isHealthy(actor, effectsInPlay(effects, input.seats, poisonClearedSeatIds))) addAutomatic(resolveAuto(action, state).map(withSourceNeeds), index);
    }
    if (confirmed) {
      effects = effects.filter(e => !endsWithStep(e, seatId, actingAs));
      for (const r of confirmed.revivals) {
        if (seats.some(s => s.seatId === r.seatId && !s.alive)) deathsBeforeRevival.set(r.seatId, deaths.length);
        ({ seats, effects } = reviveSeat({ seats, effects }, r.seatId));
      }
      if (revivalEffects) add(revivalEffects);
      add(confirmed.effects.map(e => withSourceNeeds({
        ...e, sourceCharacterId: sourceCharacterOf(e, actingAs),
        ...(e.effect === 'used' && seats.some(s => s.seatId === e.seatId && s.repeatAbility) ? { usedInPhase: `N${night}` } : {}),
      })));
      for (const d of realDeaths(confirmed.deaths, confirmed.effects)) {
        change(d.seatId, { alive: false });
        deaths.push(d);
      }
      if (gainedAbility) change(seatId, { abilityCharacterId: gainedAbility });
      for (const c of confirmed.roleChanges) change(c.seatId, {
        characterId: c.toCharacterId, alignment: c.toAlignment, ...(c.alignmentOnly ? {} : { abilityCharacterId: undefined }),
      });
    }
  }
  return { state: now(), automatic };
}

/** The character a step's effect comes from: the one it names, or else the step's own. The saved row uses the same rule. */
export function sourceCharacterOf(e: Pick<ActiveEffect, 'sourceCharacterId'>, actingAs: string): string {
  return e.sourceCharacterId ?? actingAs;
}

/** Whether an effect made before is over once this step of its source is done (the Pukka's poison of last night). */
function endsWithStep(e: ActiveEffect, seatId: string, actingAs: string): boolean {
  return e.sourceSeatId === seatId && e.sourceCharacterId === actingAs && !!moduleOrNull(actingAs)?.effectTraits?.[e.effect]?.untilNextStep;
}

const withSourceNeeds = (e: ActiveEffect): ActiveEffect => ({ ...e, ...sourceNeeds(e.sourceCharacterId, e.effect) });

/**
 * The point of the night at which a step's seat is judged, for the night screen and the saved
 * action. A step the Storyteller confirms is judged before it, so its own effects never count
 * against it. One that only has an automatic effect is judged after it: a Poisoner who picks
 * themself counts as poisoned.
 */
export function judgedAt(steps: NightStep[], index: number): number {
  const acting = moduleOrNull(steps[index].actingAs);
  return acting?.resolveAuto && !acting.resolve ? index + 1 : index;
}

/** Whether an Exorcist has stopped this seat's ability from choosing tonight. */
export function exorcisedIn(state: NightState, seatId: string): boolean {
  return state.effects.some(e => e.seatId === seatId && e.effect === 'exorcised' && effectCounts(e, state.effects));
}

/** Whether a player's choice names this seat: as a player, or as the one character asked for (the Courtier). A guess at what someone is (the Gambler) names the player only. */
function names(action: ActionInput, holder: SeatState): boolean {
  return action.targetSeatIds.includes(holder.seatId)
    || (action.targetCharacterId === holder.characterId && getCharacter(action.actingAs).actionType === 'choose_character');
}

export interface Turn { seatId: string; sourceCharacterId: string; effects: ActiveEffect[]; roleChanges: RoleChange[] }

/**
 * What this step's choice brings on its player because of whom they chose (the Goon's `onTargeted`),
 * or null. Only the first choice of that seat tonight does, in night order, whether or not it is
 * confirmed and even if its player is poisoned or drunk. Not a choice: one by a player who is dead
 * or exorcised by then, the decoy question's, or anything the Storyteller picks. One who only
 * believes they are a Demon (the Lunatic) does choose.
 */
export function turnOf(input: NightInput, index: number): Turn | null {
  for (const { seatId, characterId } of input.seats) {
    const onTargeted = moduleOrNull(characterId)?.onTargeted;
    if (!onTargeted) continue;
    for (let i = 0; i <= index; i++) {
      const { action, actingAs, seatId: actorId } = input.steps[i];
      if (!action) continue;
      const state = buildNightState(input, i);
      const holder = state.seats.find(s => s.seatId === seatId);
      const actor = state.seats.find(s => s.seatId === actorId);
      if (!holder?.alive || holder.characterId !== characterId || !names(action, holder)) continue;
      if (!actor || !(actor.alive || moduleOrNull(actingAs)?.actsWhenDead) || exorcisedIn(state, actorId)) continue;
      if (i < index) break; // someone chose this seat first
      const did = onTargeted(holder, actor, state);
      return did && { seatId, sourceCharacterId: characterId, ...did };
    }
  }
  return null;
}

/** Whether a seat is drunk in this state: a `drunk` effect that counts, or a character who always is (the Drunk). */
export function drunkAt(state: NightState, seatId: string): boolean {
  const seat = state.seats.find(s => s.seatId === seatId);
  return (!!seat && !!moduleOrNull(seat.characterId)?.alwaysDrunk)
    || state.effects.some(e => e.seatId === seatId && e.effect === 'drunk' && effectCounts(e, state.effects));
}

/** What affects this seat right now, for the Storyteller to see: each poison or drunkenness that counts, and a Vortox's rule that its info must be false. */
export function conditionsOf(
  state: { seats: Pick<SeatState, 'seatId' | 'characterId' | 'alive' | 'regainedAbility'>[]; effects: ActiveEffect[] }, seatId: string,
): Condition[] {
  const seat = state.seats.find(s => s.seatId === seatId);
  if (!seat) return [];
  const mine = state.effects.filter(e => e.seatId === seatId && effectCounts(e, state.effects));
  const found: Condition[] = moduleOrNull(seat.characterId)?.alwaysDrunk ? [{ kind: 'drunk', by: seat.characterId, bySeatId: seatId }] : [];
  for (const e of mine) {
    if (e.effect !== 'poisoned' && e.effect !== 'drunk') continue;
    if (!found.some(c => c.kind === e.effect && c.by === e.sourceCharacterId)) found.push({ kind: e.effect, by: e.sourceCharacterId, bySeatId: e.sourceSeatId });
  }
  if (getCharacter(seat.characterId).team === 'townsfolk' && !mine.some(e => e.effect === 'sober')) {
    const source = state.seats.find(s => moduleOrNull(s.characterId)?.falsifiesTownsfolk && canUseAbility(s) && isHealthy(s, state.effects));
    if (source) found.push({ kind: 'false_info', by: source.characterId, bySeatId: source.seatId });
  }
  return found;
}

/** Every seat that something affects, by seat id. */
export function conditionsBySeat(state: Parameters<typeof conditionsOf>[0]): Record<string, Condition[]> {
  return Object.fromEntries(state.seats.map(s => [s.seatId, conditionsOf(state, s.seatId)] as const).filter(([, list]) => list.length));
}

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
