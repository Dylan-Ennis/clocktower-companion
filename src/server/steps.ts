/**
 * A confirmed night step: the result the Storyteller confirms for one night action (the Demon's
 * kill, the Sailor's drink). Every row it writes (deaths, effects, role changes, revivals, info for others) carries the
 * night_actions row as `step_action_id` and the character whose ability caused it as
 * `source_character_id`, so undoing the step removes exactly its own rows and nothing the
 * Storyteller did by hand.
 */
import { getCharacter } from '@/lib/characters';
import { realDeaths } from '@/lib/characters/abilities/deaths';
import { phaseRank } from '@/lib/characters/abilities/effects';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { allowedResults, resolution } from '@/lib/characters/abilities/resolution';
import { buildNightState, exorcisedIn, sourceCharacterOf, turnOf, type Turn } from '@/lib/characters/abilities/state';
import type { ActionInput, CharacterModule, NightState, Resolution, StepResult } from '@/lib/characters/abilities/types';
import { choosesByPrompt } from '@/lib/rules/prompts';
import type { Db } from '@/server/db';
import { DEATH_STANDS_SQL, stepOrder, writeEffect } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { actionPhaseColumn, loadNight, loadSnapshot, lockNightGame, placeWithoutStep, requireNight, usesKillBox, type LoadedNight, type LoadedStep, type Rings, type SnapshotSeat } from '@/server/nightLoad';
import { writeStepInfo } from '@/server/nightInfo';
import { syncRevivedPrompts, writeGainedPrompt, writeNewDemonPrompt } from '@/server/nightPrompts';
import { notifyRoleChange } from '@/server/roleChanges';

/**
 * Rows the code before steps wrote for a confirmed kill: no `step_action_id`. A night that was
 * running during the deploy may still have them; undoing that night's kill step takes them too,
 * by the old rule (this phase's Demon-kill deaths and starpass role changes).
 */
const OLD_KILL_DEATHS = `step_action_id is null and cause in ('demon_kill', 'starpass_self_kill')`;
const OLD_KILL_CHANGES = `step_action_id is null and cause = 'starpass'`;

/** The step's night action, or null if it is gone. */
async function stepAction(tx: Db, gameId: string, phase: string, stepActionId: string): Promise<{ player_id: string; character_id_used: string } | null> {
  const { rows: [a] } = await tx.query<{ player_id: string; character_id_used: string }>(
    'select player_id, character_id_used from night_actions where id = $1 and game_id = $2 and (phase = $3 or repeat_phase = $3 or after_swap_phase = $3)',
    [stepActionId, gameId, phase]);
  return a ?? null;
}

/** The SQL that picks a step's rows in a table, with the old-code rule for a kill step. `$1` game, `$2` phase, `$3` step. */
function stepRowsWhere(oldRule: string | null): string {
  const own = 'step_action_id = $3';
  return `game_id = $1 and phase = $2 and (${oldRule ? `${own} or (${oldRule})` : own})`;
}

/** Whether the step's rows include rows the code before steps wrote (only a kill step has them). */
function hasOldRows(action: { character_id_used: string } | null): boolean {
  return !!action && usesKillBox(action.character_id_used);
}

/**
 * Sets each player's seat to what their death and revival rows say: dead if the last of them is a
 * death. Steps are saved and taken back in any order, so the seat can't follow from the change just
 * made. The order is the phases', then the night order of each step's character. Within a step a
 * revival comes before the attack. A death with no step stands where
 * `placeWithoutStep` says, as it does in the state builder. A death that only seemed to happen
 * (an `appears_dead` row with the same phase and step, `realDeaths`) leaves the seat alive, so
 * write or remove the effects before calling this.
 */
export async function settleSeats(tx: Db, gameId: string, playerIds: string[]): Promise<void> {
  if (playerIds.length === 0) return;
  const { rows: saved } = await tx.query<{
    player_id: string; phase: string; cause: string | null; source: string | null; acting: string | null; step: string | null; stands: boolean;
  }>(
    `select d.player_id, d.phase, d.cause::text as cause, d.source_character_id as source, a.character_id_used as acting, d.step_action_id as step,
            ${DEATH_STANDS_SQL} as stands, d.created_at, d.id
     from deaths d left join night_actions a on a.id = d.step_action_id where d.game_id = $1 and d.player_id = any($2::uuid[])
     union all
     select r.player_id, r.phase, null, null, a.character_id_used, r.step_action_id, r.source_character_id is not null, null, r.id
     from revivals r left join night_actions a on a.id = r.step_action_id where r.game_id = $1 and r.player_id = any($2::uuid[])
     order by created_at, id`,
    [gameId, playerIds]);
  const { rows: seeming } = await tx.query<{ player_id: string; phase: string; step: string | null }>(
    `select player_id, phase, step_action_id as step from status_effects
     where game_id = $1 and player_id = any($2::uuid[]) and effect = 'appears_dead'`, [gameId, playerIds]);
  /** One player's rows from one step (or one phase, by hand): what `realDeaths` reads together. */
  const together = (r: { player_id: string; phase: string; step: string | null }) => ({ seatId: `${r.player_id} ${r.phase} ${r.step ?? ''}` });
  const real = new Set(realDeaths(
    saved.filter(r => r.cause !== null).map(row => ({ ...together(row), row })), seeming.map(e => ({ ...together(e), effect: 'appears_dead' as const })),
  ).map(d => d.row));
  // A revival by hand has done its work once the deaths before it no longer stand.
  const rows = saved.filter(r => r.stands && (r.cause === null || real.has(r)));
  const { rows: [game] } = await tx.query<{ script_id: string }>('select script_id from games where id = $1', [gameId]);
  const { rows: atDusk } = await tx.query<{ phase: string; character_id: string; acting_character_id: string }>(
    `select np.phase, np.character_id, np.acting_character_id from night_prompts np join seats s on s.id = np.seat_id
     where np.game_id = $1 and np.kind = 'dusk' and np.phase = any($2::text[]) order by s.seat_number`,
    [gameId, [...new Set(rows.filter(r => r.acting === null).map(r => r.phase))]]);
  const placeOf = (r: (typeof rows)[number]) => (r.acting !== null ? stepOrder(r.phase, r.acting, game.script_id) : placeWithoutStep(
    r.phase, r.source, atDusk.filter(s => s.phase === r.phase).map(s => ({ characterId: s.character_id, actingAs: s.acting_character_id })), game.script_id));
  rows.sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase) || placeOf(a) - placeOf(b) || Number(a.cause !== null) - Number(b.cause !== null));
  for (const playerId of new Set(playerIds)) {
    const last = rows.findLast(r => r.player_id === playerId);
    const death = last && last.cause !== null ? last : null;
    await tx.query(
      'update seats set is_alive = $3, died_in_phase = $4, death_cause = $5 where game_id = $1 and player_id = $2',
      [gameId, playerId, death === null, death?.phase ?? null, death?.cause ?? null]);
  }
}

interface Who { characterId: string; alignment: string }

/** This phase's role changes of one player, in night order (one with no step comes first). */
async function roleChangesOf(tx: Db, gameId: string, phase: string, playerId: string): Promise<{ id: string; from: Who; to: Who }[]> {
  const { rows } = await tx.query<{
    id: string; from_character_id: string; from_alignment: string; to_character_id: string; to_alignment: string; acting: string | null; script_id: string;
  }>(
    `select rc.id, rc.from_character_id, rc.from_alignment, rc.to_character_id, rc.to_alignment, a.character_id_used as acting, g.script_id
     from role_changes rc join games g on g.id = rc.game_id left join night_actions a on a.id = rc.step_action_id
     where rc.game_id = $1 and rc.phase = $2 and rc.player_id = $3 order by rc.recorded_at nulls first, rc.id`, [gameId, phase, playerId]);
  return rows.sort((a, b) => stepOrder(phase, a.acting, a.script_id) - stepOrder(phase, b.acting, b.script_id)).map(r => ({
    id: r.id, from: { characterId: r.from_character_id, alignment: r.from_alignment }, to: { characterId: r.to_character_id, alignment: r.to_alignment },
  }));
}

/** Who a player was before this phase changed anything about them. Ask before adding or removing a change. */
async function whoBefore(tx: Db, gameId: string, phase: string, playerId: string): Promise<Who> {
  const [first] = await roleChangesOf(tx, gameId, phase, playerId);
  if (first) return first.from;
  const { rows: [seat] } = await tx.query<{ current_character_id: string; current_alignment: string }>(
    'select current_character_id, current_alignment from seats where game_id = $1 and player_id = $2', [gameId, playerId]);
  if (!seat) throw new AppError('NOT_FOUND', 'Seat not found');
  return { characterId: seat.current_character_id, alignment: seat.current_alignment };
}

/**
 * Makes a player's role changes of this phase follow on from each other in night order, starting
 * from who they were before it, and sets their seat to the last. Steps are confirmed and taken back
 * in any order, so neither can be read off the seat as it happens to be.
 */
async function settleRole(tx: Db, gameId: string, phase: string, playerId: string, before: Who): Promise<void> {
  let who = before;
  for (const c of await roleChangesOf(tx, gameId, phase, playerId)) {
    await tx.query('update role_changes set from_character_id = $2, from_alignment = $3 where id = $1', [c.id, who.characterId, who.alignment]);
    who = c.to;
  }
  await tx.query('update seats set current_character_id = $3, current_alignment = $4 where game_id = $1 and player_id = $2',
    [gameId, playerId, who.characterId, who.alignment]);
}

/** Writes a step's result: its outcome, deaths, role changes, effects, revivals and info for others, and updates the seats. */
export async function applyResolution(tx: Db, gameId: string, phase: string, stepActionId: string, r: Resolution): Promise<void> {
  const action = await stepAction(tx, gameId, phase, stepActionId);
  if (!action) throw new AppError('NOT_FOUND', 'Night action not found');
  const source = action.character_id_used;
  const { rows: seats } = await tx.query<{ id: string; player_id: string }>('select id, player_id from seats where game_id = $1', [gameId]);
  const players = new Map(seats.map(s => [s.id, s.player_id]));
  const playerOf = (seatId: string): string => {
    const p = players.get(seatId);
    if (!p) throw new AppError('NOT_FOUND', 'Seat not found');
    return p;
  };

  // The Storyteller's own protection is no character, so the column stays empty for it.
  const blockedBy = r.blockedBy !== undefined && moduleOrNull(r.blockedBy) ? r.blockedBy : null;
  await tx.query('update night_actions set outcome = $2, ability_worked = $3, blocked_by_character_id = $4 where id = $1',
    [stepActionId, r.outcome, r.abilityWorked, blockedBy]);
  for (const v of r.revivals) {
    await tx.query(
      'insert into revivals (game_id, phase, player_id, source_character_id, step_action_id) values ($1, $2, $3, $4, $5)',
      [gameId, phase, playerOf(v.seatId), source, stepActionId]);
  }
  for (const d of r.deaths) {
    await tx.query(
      `insert into deaths (game_id, phase, player_id, cause, caused_by_player_id, source_character_id, step_action_id)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [gameId, phase, playerOf(d.seatId), d.cause, d.sourceSeatId ? playerOf(d.sourceSeatId) : null, d.sourceCharacterId, stepActionId]);
  }
  const cause = r.roleChangeCause;
  for (const c of r.roleChanges) {
    const from = await whoBefore(tx, gameId, phase, playerOf(c.seatId));
    await tx.query(
      `insert into role_changes (game_id, phase, player_id, from_character_id, to_character_id, from_alignment, to_alignment, cause,
                                 source_character_id, step_action_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [gameId, phase, playerOf(c.seatId), from.characterId, c.toCharacterId, from.alignment, c.toAlignment, cause,
        c.sourceCharacterId ?? source, stepActionId]);
    await settleRole(tx, gameId, phase, playerOf(c.seatId), from);
  }
  for (const e of r.effects) {
    await writeEffect(tx, {
      gameId, phase, playerId: playerOf(e.seatId), effect: e.effect, endsPhase: e.endsPhase ?? null,
      sourcePlayerId: e.sourceSeatId ? playerOf(e.sourceSeatId) : null, sourceCharacterId: sourceCharacterOf(e, source), stepActionId,
    });
  }
  await settleSeats(tx, gameId, [...r.deaths, ...r.revivals].map(x => playerOf(x.seatId)));
  await writeStepInfo(tx, { gameId, phase, stepActionId, sourceCharacterId: source }, r.infoFor);
}

/**
 * Takes back a confirmed step: removes exactly its rows, puts the seats back, and clears the
 * action's outcome. For a kill step it also takes the rows the code before steps wrote for
 * that kill (see OLD_KILL_DEATHS).
 */
export async function undoStep(tx: Db, gameId: string, phase: string, stepActionId: string): Promise<void> {
  const old = hasOldRows(await stepAction(tx, gameId, phase, stepActionId));
  const params = [gameId, phase, stepActionId];

  // A player whose death here only seemed to happen, and who was then marked dead by hand for real:
  // without this step that second death would be their first. The Storyteller undoes it first.
  const { rows: later } = await tx.query(
    `select 1 from status_effects e join deaths d on d.game_id = e.game_id and d.phase = e.phase and d.player_id = e.player_id and d.step_action_id is null
     where e.game_id = $1 and e.phase = $2 and e.step_action_id = $3 and e.effect = 'appears_dead' limit 1`, params);
  if (later.length) throw new AppError('INVALID_STATE', 'Undo their later death first');

  const { rows: deaths } = await tx.query<{ player_id: string }>(
    `delete from deaths where ${stepRowsWhere(old ? OLD_KILL_DEATHS : null)} returning player_id`, params);
  const { rows: revived } = await tx.query<{ player_id: string }>(
    `delete from revivals where ${stepRowsWhere(null)} returning player_id`, params);
  await tx.query(`delete from status_effects where ${stepRowsWhere(null)}`, params);
  await settleSeats(tx, gameId, [...deaths, ...revived].map(r => r.player_id));

  await tx.query(`delete from info_given where ${stepRowsWhere(null)}`, params);

  const { rows: changes } = await tx.query<{ id: string; player_id: string }>(
    `select id, player_id from role_changes where ${stepRowsWhere(old ? OLD_KILL_CHANGES : null)}`, params);
  for (const c of changes) {
    const from = await whoBefore(tx, gameId, phase, c.player_id);
    await tx.query('delete from role_changes where id = $1', [c.id]);
    await settleRole(tx, gameId, phase, c.player_id, from);
  }

  await tx.query('update night_actions set outcome = null, ability_worked = null, blocked_by_character_id = null, prefill_key = null where id = $1', [stepActionId]);
}

/** Who died and who changed character in a confirmed step (old-code rows included, as undoStep takes them). */
export async function stepResults(
  tx: Db, gameId: string, phase: string, stepActionId: string,
): Promise<{ diedPlayerIds: string[]; changedPlayerIds: string[] }> {
  const old = hasOldRows(await stepAction(tx, gameId, phase, stepActionId));
  const params = [gameId, phase, stepActionId];
  const { rows: deaths } = await tx.query<{ player_id: string }>(
    `select player_id from deaths where ${stepRowsWhere(old ? OLD_KILL_DEATHS : null)}`, params);
  const { rows: changes } = await tx.query<{ player_id: string }>(
    `select player_id from role_changes where ${stepRowsWhere(old ? OLD_KILL_CHANGES : null)}`, params);
  return { diedPlayerIds: deaths.map(d => d.player_id), changedPlayerIds: changes.map(c => c.player_id) };
}

// ---------------------------------------------------------------- the generic step: any character with a `resolve`, the kill box apart

/** What the Storyteller sees of a resolution: the parts, without where they come from. */
export function toStepResult(r: Resolution): StepResult {
  return {
    outcome: r.outcome,
    deaths: r.deaths.map(({ seatId, cause, unstoppable }) => ({ seatId, cause, ...(unstoppable ? { unstoppable } : {}) })),
    effects: r.effects.map(({ seatId, effect, endsPhase }) => ({ seatId, effect, endsPhase: endsPhase ?? null })),
    revivals: r.revivals.map(v => v.seatId),
    roleChanges: r.roleChanges.map(({ seatId, toCharacterId, toAlignment, alignmentOnly }) =>
      ({ seatId, toCharacterId, toAlignment, ...(alignmentOnly ? { alignmentOnly } : {}) })),
    infoFor: r.infoFor,
    ...(r.blockedBy ? { blockedBy: r.blockedBy } : {}),
  };
}

/** A value as JSON with its keys in alphabetical order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) =>
    (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
}

/** A result as text: equal for results that say the same thing, whatever order their lists are in. */
export function prefillKey(r: StepResult): string {
  const list = (items: readonly unknown[]) => items.map(canonical).sort();
  return canonical({
    outcome: r.outcome,
    deaths: list(r.deaths.map(d => ({ seatId: d.seatId, cause: d.cause, unstoppable: !!d.unstoppable }))),
    effects: list(r.effects),
    revivals: list(r.revivals),
    roleChanges: list(r.roleChanges),
    infoFor: list(r.infoFor),
    blockedBy: r.blockedBy ?? null,
  });
}

/**
 * A suggestion as the text saved with its confirmation (`prefill_key`). Whether someone is to be
 * picked to die is part of it: the suggestion itself names nobody then.
 */
function suggestionKey(suggestion: Resolution, result: StepResult | null): string {
  const revived = result?.revivals[0];
  const s = (revived !== undefined ? suggestion.revivalResults?.[revived] : undefined) ?? suggestion;
  return prefillKey(toStepResult(s)) + (s.choices.some(c => c.kind === 'pick_victim') ? ' pick_victim' : '');
}

/**
 * Whether the player picked to die in a confirmed step is no longer one who could be, or their
 * death would now leave something else: a Zombuul dead for good once its first death, only a
 * seeming one, is taken back.
 */
function victimChanged(suggestion: Resolution, confirmed: Resolution): boolean {
  if (!confirmed.deaths.length || !suggestion.choices.some(c => c.kind === 'pick_victim')) return false;
  const was = toStepResult(confirmed);
  return !allowedResults(suggestion, was).some(r => prefillKey(toStepResult(r)) === prefillKey(was));
}

/** Checks saved revivals against the current suggestion, even after the optional choice disappears. */
function revivalChanged(suggestion: Resolution, confirmed: Resolution): boolean {
  if (!confirmed.revivals.length) return false;
  const was = toStepResult(confirmed);
  const saved = [...was.revivals].sort();
  return !allowedResults(suggestion, was).some(r => {
    const allowed = r.revivals.map(v => v.seatId).sort();
    return allowed.length === saved.length && allowed.every((id, i) => id === saved[i]);
  });
}

export interface GenericStep {
  step: LoadedStep;
  /** What the character's module suggests as the night stands now. */
  suggestion: Resolution;
  prefill: StepResult;
  confirmed: StepResult | null;
  /** Confirmed, but the suggestion is no longer the one it was confirmed on. */
  outOfDate: boolean;
  /** Choosing whom they chose made them drunk (the Goon), and that is why their ability fails. */
  turned: boolean;
}

/**
 * What the step would do now: the module's answer, with the rules that hold for every character.
 * The dead lose their ability at once, whatever they chose while alive. Someone who only believes
 * they are a Demon (the Lunatic) chooses like one and nothing comes of it. An exorcised
 * player's choice tonight counts for nothing, but what their ability does without one (a death
 * left from last night, someone coming back to life) still happens.
 */
function suggestionFor(action: ActionInput, state: NightState, resolve: (action: ActionInput, state: NightState) => Resolution): Resolution {
  const { seatId, actingAs } = action;
  const me = state.seats.find(s => s.seatId === seatId);
  const acts = moduleOrNull(actingAs)?.actsWhenDead || me?.alive || me?.regainedAbility;
  const isDemon = (characterId: string) => getCharacter(characterId).team === 'demon';
  if (!me || !acts || (isDemon(actingAs) && !isDemon(me.characterId))) return resolution('no_action', { abilityWorked: false });
  const actingState = me.regainedAbility || action.repeat ? {
    ...state,
    effects: state.effects.filter(e => !(e.effect === 'used' && e.seatId === me.seatId && e.sourceCharacterId === actingAs)),
  } : state;
  if (!exorcisedIn(state, seatId)) return resolve(action, actingState);
  return { ...resolve({ ...action, targetSeatIds: [], targetCharacterId: null }, state), outcome: 'exorcised', abilityWorked: false };
}

/**
 * The suggestion when choosing that player turned against the chooser (the Goon): they are drunk
 * before their own ability is resolved, and both belong to this step, confirmed and taken back with
 * it. A character with no `resolve` (the Chambermaid) has a step for that alone.
 */
function turnedSuggestion(action: ActionInput, state: NightState, turn: Turn, resolve: CharacterModule['resolve']): Resolution {
  const asTurned = moduleOrNull(action.actingAs)?.worksDespiteTurn ? state
    : { ...state, effects: [...state.effects, ...turn.effects], turn: { seatId: turn.seatId, effects: turn.effects } };
  const suggestion = suggestionFor(action, asTurned, resolve ?? (() => resolution('poisoned_no_effect', { abilityWorked: false })));
  const withTurn = (r: Resolution): Resolution => ({
    ...r, effects: [...r.effects, ...turn.effects],
    roleChanges: [...r.roleChanges, ...turn.roleChanges.map(c => ({ ...c, sourceCharacterId: turn.sourceCharacterId }))],
  });
  const { revivalResults } = suggestion;
  return {
    ...withTurn(suggestion),
    ...(revivalResults && { revivalResults: Object.fromEntries(Object.entries(revivalResults).map(([id, r]) => [id, withTurn(r)])) }),
  };
}

/**
 * The generic step at this point of the night, or null: a character without one, the kill box, a
 * player who is still choosing, or one who acts by choosing but was asked nothing tonight (their
 * once-per-game ability is spent). While they are still choosing, a character whose module says
 * `actsUnanswered` gets the step without a choice, as long as it does something. A step the
 * Storyteller runs alone is there only when it has something to say (not for a Gossip killed
 * before it). The one place that asks a module for its suggestion.
 */
export function genericStep(night: LoadedNight, index: number): GenericStep | null {
  const step = night.steps[index];
  const acting = step && (!usesKillBox(step.actingAs) || step.repeat) ? moduleOrNull(step.actingAs) : null;
  if (!acting) return null;
  const { seatId, actingAs, action, confirmed, waiting } = step;
  const turn = turnOf(night, index);
  const { resolve } = acting;
  if (!resolve && !turn && !confirmed) return null;
  if (waiting ? !acting.actsUnanswered : !action && choosesByPrompt(getCharacter(actingAs))) return null;
  const state = buildNightState(night, index);
  const use = { ...(action ?? { seatId, actingAs, targetSeatIds: [] }), repeat: step.repeat };
  const suggestion = turn && action ? turnedSuggestion(use, state, turn, resolve)
    : suggestionFor(use, state, resolve ?? (() => resolution('recorded')));
  const prefill = toStepResult(suggestion);
  if (waiting && !confirmed && !prefill.blockedBy && !prefill.deaths.length && !prefill.effects.length && !prefill.revivals.length) return null;
  if (!action && suggestion.outcome === 'no_action') return null;
  const key = action?.prefillKey ?? null;
  const confirmedResult = confirmed && toStepResult(confirmed);
  return {
    step, suggestion, prefill, confirmed: confirmedResult,
    outOfDate: confirmed !== null && key !== null && (
      key !== suggestionKey(suggestion, confirmedResult) || victimChanged(suggestion, confirmed) || revivalChanged(suggestion, confirmed)
    ),
    turned: turn !== null && !suggestion.abilityWorked,
  };
}

/** Whether a confirmed step's suggestion has changed since. Dawn waits until it is confirmed again. */
export function hasOutOfDateStep(night: LoadedNight): boolean {
  return night.steps.some((_, i) => genericStep(night, i)?.outOfDate);
}

/** The first step dawn may not pass over (`mustConfirm`), or null. One whose player to die, or whose killer, is marked dead tonight by hand is settled. */
export function unsettledStep(night: LoadedNight): GenericStep | null {
  const byHand = new Set(night.steps.flatMap(s => (s.seatId === '' ? s.confirmed?.deaths.map(d => d.seatId) ?? [] : [])));
  for (const index of night.steps.keys()) {
    const { seatId, actingAs, confirmed, action } = night.steps[index];
    if (confirmed || !moduleOrNull(actingAs)?.mustConfirm) continue;
    if ([seatId, ...(action?.targetSeatIds ?? [])].some(id => byHand.has(id))) continue;
    const step = genericStep(night, index);
    if (step && (step.suggestion.deaths.length || step.suggestion.choices.length)) return step;
  }
  return null;
}

export function resolvesImmediately(actingAs: string): boolean {
  const ability = moduleOrNull(actingAs);
  return !!(ability?.swapsWithDemon || ability?.borrowsAbility);
}

function waitingForResolution(step: LoadedStep): boolean {
  return !!step.action && !step.confirmed && resolvesImmediately(step.actingAs);
}

export function pendingImmediateChoice(night: LoadedNight): boolean {
  return night.steps.some(waitingForResolution);
}

export async function requireKillUnlocked(tx: Db, gameId: string, phase: string): Promise<void> {
  const { rows } = await tx.query(
    `select 1 from night_prompts where game_id = $1 and phase = $2 and kind = 'triggered' limit 1`, [gameId, phase]);
  if (rows.length) throw new AppError('KILL_LOCKED', 'The kill is locked: a triggered prompt has already been sent');
}

/** A choice saved before the swap belongs to the former Demon. It can no longer take effect. */
async function cancelOldDemonTurn(tx: Db, gameId: string, phase: string, night: LoadedNight, seatId: string): Promise<void> {
  const oldTurns = night.steps.filter(s => s.seatId === seatId && s.action && getCharacter(s.actingAs).team === 'demon');
  for (const turn of oldTurns) {
    const actionId = turn.action!.id;
    if (turn.confirmed) {
      await requireKillUnlocked(tx, gameId, phase);
      await undoStep(tx, gameId, phase, actionId);
    }
    await tx.query("update night_actions set outcome = 'no_action', ability_worked = false where id = $1", [actionId]);
  }
}

/**
 * A phone can submit before an earlier actor. Resolve the pick under the game lock as soon
 * as those turns have established the chooser's health and the target's identity.
 */
export async function resolveImmediateChoices(tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[]): Promise<string[]> {
  if (!snapshot.some(s => s.answered && resolvesImmediately(s.actingAs))) return [];
  const { rows } = await tx.query<{ character_id_used: string }>(
    `select character_id_used from night_actions where game_id = $1 and (phase = $2 or repeat_phase = $2 or after_swap_phase = $2)
       and outcome is null`, [gameId, phase]);
  if (!rows.some(r => resolvesImmediately(r.character_id_used))) return [];
  const night = await loadNight(tx, gameId, phase, snapshot);
  const ring: string[] = [];
  for (const [index, step] of night.steps.entries()) {
    if (!waitingForResolution(step)) continue;
    if (night.steps.slice(0, index).some(s => {
      const ability = moduleOrNull(s.actingAs);
      return (s.waiting && !!ability?.resolveAuto) || (!s.confirmed && !!ability?.resolve && (s.waiting || !!s.action));
    })) return ring;

    const action = step.action!;
    const result = genericStep(night, index)!.suggestion;
    const demon = result.roleChanges.find(c => c.seatId === step.seatId && getCharacter(c.toCharacterId).team === 'demon');
    if (demon) await cancelOldDemonTurn(tx, gameId, phase, night, action.targetSeatIds[0]);
    await applyResolution(tx, gameId, phase, action.id, result);
    await logEvent(tx, {
      gameId, phase, actor: 'system', type: 'step_confirmed', payload: { seatId: step.seatId, result: toStepResult(result) },
    });
    // A Goon may change alignment without a trade. Keep its usual dawn notification.
    step.confirmed = result;
    if (moduleOrNull(step.actingAs)?.borrowsAbility && action.targetCharacterId && result.abilityWorked) {
      step.gainedAbility = action.targetCharacterId;
      await writeGainedPrompt(tx, gameId, phase, night.scriptId, snapshot, {
        seatId: step.seatId, characterId: step.actingAs, actingAs: action.targetCharacterId, source: step.actingAs,
      });
      await tx.query("update night_prompts set closed_at = now() where game_id = $1 and phase = $2 and seat_id = $3 and kind = $4",
        [gameId, phase, step.seatId, action.kind]);
      ring.push(snapshot.find(s => s.seatId === step.seatId)!.channelKey);
    }
    if (!demon) continue;

    for (const change of result.roleChanges) {
      const seat = snapshot.find(s => s.seatId === change.seatId)!;
      await notifyRoleChange(tx, gameId, phase, {
        seatId: seat.seatId, playerId: seat.playerId, characterId: change.toCharacterId,
        alignment: change.toAlignment, stepActionId: action.id,
      });
      ring.push(seat.channelKey);
    }
    await writeNewDemonPrompt(tx, gameId, phase, snapshot, step.seatId, demon.toCharacterId);
    return ring;
  }
  return ring;
}

/** Which of a seat's turns tonight: its own when nothing is said, its second use, or the one it gained during the night. */
export interface WhichTurn { repeat?: boolean; afterSwap?: boolean }

/** Locks the night and finds a seat's generic step in it, or refuses. */
async function lockStep(tx: Db, gameId: string, seatId: string, { repeat = false, afterSwap = false }: WhichTurn) {
  const game = await lockNightGame(tx, gameId);
  const phase = requireNight(game);
  const snapshot = await loadSnapshot(tx, gameId, phase);
  if (snapshot.length === 0) throw new AppError('INVALID_STATE', 'Send the night prompts (Dusk) first');
  const seat = snapshot.find(s => s.seatId === seatId);
  if (!seat) throw new AppError('NOT_FOUND', 'Seat not found');
  const night = await loadNight(tx, gameId, phase, snapshot);
  const mine = night.steps.flatMap((s, i) => (s.seatId === seatId && !!s.repeat === repeat && (!afterSwap || s.afterSwap) ? [i] : []));
  const found = mine.map(i => genericStep(night, i)).find(s => s !== null);
  if (!found) {
    const waiting = mine.some(i => night.steps[i].waiting);
    throw new AppError('INVALID_STATE', waiting ? 'Wait for this player to choose' : 'There is no step to confirm for this player tonight');
  }
  if (resolvesImmediately(found.step.actingAs) || (moduleOrNull(found.step.actingAs)?.changesCharacter && found.confirmed)) {
    throw new AppError('INVALID_STATE', 'This choice resolves automatically.');
  }
  // A gained turn may have nothing to choose (a new Evil Twin): then its action is only what confirming made.
  const chose = found.step.afterSwap ? choosesByPrompt(getCharacter(found.step.actingAs))
    : repeat ? !!found.step.action : seat.realPrompt && seat.answered;
  return { phase, ring: [game.st_channel_key], playerId: seat.playerId, chose,
    found, pendingSwap: pendingImmediateChoice(night) };
}

/**
 * The Storyteller confirms a step: the suggestion as the night stands now, with any of its choices
 * made. Anything else is refused, so a screen that is behind can't save a result that no longer
 * fits. Confirming again replaces the earlier result.
 */
export async function confirmStep(db: Db, gameId: string, input: { seatId: string; result: StepResult } & WhichTurn): Promise<Rings> {
  return db.transaction(async tx => {
    const { phase, ring, playerId, found, pendingSwap } = await lockStep(tx, gameId, input.seatId, input);
    const wanted = prefillKey(input.result);
    const chosen = allowedResults(found.suggestion, input.result).find(r => prefillKey(toStepResult(r)) === wanted);
    if (!chosen) throw new AppError('INVALID_INPUT', 'That does not fit this step as it stands now. Check it again.');

    // An unchanged revival confirmation keeps any starting information already saved for it.
    if (chosen.revivals.length && found.confirmed && !found.outOfDate && prefillKey(found.confirmed) === wanted) return { ring };

    let actionId = found.step.action?.id;
    if (actionId) {
      await undoStep(tx, gameId, phase, actionId);
    } else {
      // The player chose nothing (a step the Storyteller runs alone, or a choice still open), so it has no action yet.
      const phaseColumn = actionPhaseColumn(input.repeat ? 'repeat' : found.step.afterSwap ? 'after_swap' : 'dusk');
      const { rows: [made] } = await tx.query<{ id: string }>(
        `insert into night_actions (game_id, ${phaseColumn}, player_id, character_id_used) values ($1, $2, $3, $4) returning id`,
        [gameId, phase, playerId, found.step.actingAs]);
      actionId = made.id;
    }

    // Check deaths after the undo, with revivals in this result taking effect before its deaths.
    const deathsWithoutRevival = chosen.deaths.filter(d => !chosen.revivals.some(r => r.seatId === d.seatId));
    const { rows: dead } = await tx.query(
      'select 1 from seats where game_id = $1 and id = any($2::uuid[]) and not is_alive limit 1', [gameId, deathsWithoutRevival.map(d => d.seatId)]);
    if (dead.length) throw new AppError('BAD_REQUEST', 'That player is already marked dead. Undo that death first, then confirm this step.');
    // Nor does anyone only seem to die twice (a Zombuul marked by hand or by a later step, then by its own step, which comes first).
    const { rows: [seemed] } = await tx.query<{ by: string | null }>(
      `select a.character_id_used as by from status_effects e join seats s on s.game_id = e.game_id and s.player_id = e.player_id
       left join night_actions a on a.id = e.step_action_id
       where e.game_id = $1 and s.id = any($2::uuid[]) and e.effect = 'appears_dead' limit 1`,
      [gameId, chosen.effects.filter(e => e.effect === 'appears_dead').map(e => e.seatId)]);
    if (seemed) {
      throw new AppError('BAD_REQUEST', seemed.by
        ? `That player already seems to die in a later step. Undo the ${getCharacter(seemed.by).name}’s step first, then confirm this one.`
        : 'That player already seemed to die tonight, marked by hand. Undo that death first, then confirm this step.');
    }

    await applyResolution(tx, gameId, phase, actionId, chosen);
    await tx.query('update night_actions set prefill_key = $2 where id = $1', [actionId, suggestionKey(found.suggestion, input.result)]);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'step_confirmed', payload: { seatId: input.seatId, result: toStepResult(chosen) } });
    const revived = await syncRevivedPrompts(tx, gameId, phase);
    const changed = pendingSwap ? await resolveImmediateChoices(tx, gameId, phase, await loadSnapshot(tx, gameId, phase)) : [];
    return { ring: [...ring, ...revived, ...changed] };
  });
}

/** Takes back a confirmed generic step. Later steps that relied on it keep their rows and go out of date. */
export async function undoGenericStep(db: Db, gameId: string, seatId: string, which: WhichTurn = {}): Promise<Rings> {
  return db.transaction(async tx => {
    const { phase, ring, chose, found } = await lockStep(tx, gameId, seatId, which);
    const { action } = found.step;
    if (!action || action.outcome === null) throw new AppError('INVALID_STATE', 'There is nothing to undo');
    await undoStep(tx, gameId, phase, action.id);
    // Confirming made this action, not the player: it goes too.
    if (!chose) await tx.query('delete from night_actions where id = $1', [action.id]);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'step_undone', payload: { seatId } });
    return { ring: [...ring, ...await syncRevivedPrompts(tx, gameId, phase)] };
  });
}
