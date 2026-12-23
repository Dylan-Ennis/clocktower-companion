/**
 * Whether a planned death lands: who stops it, whether the Storyteller may move it to someone
 * else, and who takes over when the Demon dies. Character modules may import this file: like
 * health.ts it never imports the registry (the registry imports the modules), so the registry
 * hands it the hook lookup instead.
 */
import { getCharacter, regularPlayerCount } from '@/lib/characters';
import { appearsDead } from './effects';
import { canUseAbility, effectCounts, isHealthy, liveEffects } from './health';
import { resolution } from './resolution';
import type { ActionInput, ActiveEffect, CharacterModule, DeathAnswer, EffectKind, NightState, PlannedDeath, Resolution, SeatState } from './types';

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
    const ability = seat.abilityCharacterId ?? seat.characterId;
    const holder = seat.abilityCharacterId || seat.regainedAbility
      ? { ...seat, characterId: ability, alive: canUseAbility(seat) } : seat;
    const answer = hooks(ability)?.preventsDeath?.(death, holder, state) ?? null;
    if (answer) answers.push({ seat: holder, answer });
  }
  return answers;
}

export interface DeathOutcome {
  lands: boolean;
  /** The character whose ability stopped it ('storyteller' for the Storyteller's own protection). Null if it lands, or if the seat is already dead. */
  blockedBy: string | null;
  /**
   * What the death leaves behind: a stopped one, that the Fool's ability is used; one that only
   * seems to happen, that the player appears dead and has used their ability. Part of the result
   * the Storyteller confirms.
   */
  extraEffects: ActiveEffect[];
  /** It lands for the table, but the player is really still alive (the Zombuul's first death). */
  onlySeems?: true;
}

/** An effect a seat's own ability leaves on itself, for the rest of the game. */
const ownMark = (seat: SeatState, effect: EffectKind): ActiveEffect =>
  ({ seatId: seat.seatId, effect, sourceSeatId: seat.seatId, sourceCharacterId: seat.characterId, needsLiveSource: false, endsPhase: null });

/**
 * Whether the dying player's own ability turns this death into one that only seems to happen, and
 * the effects that leaves. For a death nothing is allowed to stop (marked by the Storyteller, or an
 * execution that was let through); `deathOutcome` asks it too, after everything that could stop the death.
 */
export function seemingDeath(death: PlannedDeath, state: NightState): ActiveEffect[] | null {
  if (death.unstoppable) return null;
  const seat = hookAnswers(death, state).find(a => a.answer === 'appears_dead')?.seat;
  return seat ? [ownMark(seat, 'appears_dead'), ownMark(seat, 'used')] : null;
}

/**
 * The one check every death goes through, by night and by day: does it land, and if not, who
 * stopped it. `state` is the moment just before the death, its effects the ones that still hold.
 * Effects on the seat come first, then abilities that always prevent, and abilities that work only
 * once come last, so they are never spent when something else already saved the player. One that
 * only seems to happen still lands: it is saved and announced like any other.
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
    if (once) return stopped(once.characterId, [ownMark(once, 'used')]);
    const seeming = seemingDeath(death, state);
    if (seeming) return { lands: true, onlySeems: true, blockedBy: null, extraEffects: seeming };
  }
  return { lands: true, blockedBy: null, extraEffects: [] };
}

/**
 * The deaths of one saved result that really killed. An `appears_dead` saved with them means that
 * player's first death only seemed to happen; a later one in the same result (two marked by hand
 * on the same night) is real. `deaths` in the order they happened.
 */
export function realDeaths<D extends { seatId: string }>(deaths: D[], effects: Pick<ActiveEffect, 'seatId' | 'effect'>[]): D[] {
  return deaths.filter((d, i) => !appearsDead(d.seatId, effects) || deaths.findIndex(x => x.seatId === d.seatId) !== i);
}

/** The state as it was before this step's choice turned against the chooser (`NightState.turn`). */
export function beforeTurn(state: NightState): NightState {
  const { turn, ...rest } = state;
  return turn ? { ...rest, effects: state.effects.filter(e => !turn.effects.includes(e)) } : state;
}

/**
 * Several deaths by one character, one after the other: each is judged with the earlier ones done,
 * so a Tea Lady who dies first no longer protects anyone. Once the killer is dead, poisoned or
 * drunk, the rest don't happen: one of them may be the player whose choice makes the killer drunk
 * (the Goon), when its turn comes. `blockedBy` names whoever stopped the first death that was stopped;
 * `survivors` says it for each player who lives.
 */
export function landDeaths(planned: PlannedDeath[], state: NightState): Pick<Resolution, 'deaths' | 'effects' | 'blockedBy'> & Required<Pick<Resolution, 'survivors'>> {
  const deaths: PlannedDeath[] = [];
  const effects: ActiveEffect[] = [];
  const survivors: { seatId: string; savedBy: string | null }[] = [];
  let blockedBy: string | undefined;
  const { turn } = state;
  // Chosen, but not to be killed now (the Pukka's new player): then the choice came first.
  let now = turn && planned.some(d => d.seatId === turn.seatId) ? beforeTurn(state) : state;
  for (const [i, death] of planned.entries()) {
    if (turn && death.seatId === turn.seatId) now = { ...now, effects: liveEffects([...now.effects, ...turn.effects], now.seats) };
    const killer = now.seats.find(s => s.seatId === death.sourceSeatId);
    if (killer && (!canUseAbility(killer) || !isHealthy(killer, now.effects))) {
      const left = planned.slice(i).filter(d => now.seats.some(s => s.seatId === d.seatId && s.alive));
      survivors.push(...left.map(d => ({ seatId: d.seatId, savedBy: null })));
      break;
    }
    const { lands, onlySeems, blockedBy: by, extraEffects } = deathOutcome(death, now);
    if (lands) deaths.push(death);
    if (by) survivors.push({ seatId: death.seatId, savedBy: by });
    blockedBy ??= by ?? undefined;
    effects.push(...extraEffects);
    const seats = lands && !onlySeems ? now.seats.map(s => (s.seatId === death.seatId ? { ...s, alive: false } : s)) : now.seats;
    now = { ...now, seats, effects: liveEffects([...now.effects, ...extraEffects], seats) };
  }
  return { deaths, effects, blockedBy, survivors };
}

/** A Demon's attack on the players it chose, in the order chosen: what most Demons do in their step. */
export function demonAttack(action: ActionInput, state: NightState): Resolution {
  const { seatId, actingAs, targetSeatIds } = action;
  if (targetSeatIds.length === 0) return resolution('no_action');
  const me = state.seats.find(s => s.seatId === seatId);
  const first = targetSeatIds[0] === state.turn?.seatId;
  if (!me || !isHealthy(me, (first ? state : beforeTurn(state)).effects)) return resolution('poisoned_no_effect', { abilityWorked: false });
  return killsResolution(landDeaths(targetSeatIds.map(t => demonKill(t, seatId, actingAs)), state));
}

export function demonKill(target: string, demonSeatId: string, demonCharacterId: string): PlannedDeath {
  return { seatId: target, cause: 'demon_kill', sourceCharacterId: demonCharacterId, sourceSeatId: demonSeatId };
}

/** The result of a step that kills: someone died, or their death was stopped, or the chosen players were dead already. */
export function killsResolution(landed: ReturnType<typeof landDeaths>): Resolution {
  return resolution(landed.deaths.length ? 'kill_succeeded' : landed.blockedBy ? 'blocked' : 'recorded', landed);
}

/** A step that is one death by the character's own ability (the Godfather's, the Moonchild's): it lands, or something stops it. */
export function abilityDeath(seatId: string, by: Pick<ActionInput, 'seatId' | 'actingAs'>, state: NightState): Resolution {
  const death: PlannedDeath = { seatId, cause: 'ability', sourceCharacterId: by.actingAs, sourceSeatId: by.seatId };
  const { lands, blockedBy, extraEffects } = deathOutcome(death, state);
  return resolution(blockedBy ? 'blocked' : 'recorded', {
    deaths: lands ? [death] : [], effects: extraEffects, blockedBy: blockedBy ?? undefined, survivors: blockedBy ? [{ seatId, savedBy: blockedBy }] : [],
  });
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
  const regularAlive = regularPlayerCount(alive);
  const takesOver = demon && minions.find(s => takesOverFromDemon(s, demon, regularAlive, isHealthy(s, state.effects)) !== null);
  return (takesOver ?? minions[0])?.seatId ?? null;
}
