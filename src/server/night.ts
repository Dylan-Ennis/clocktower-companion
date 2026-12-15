import type { Db } from '@/server/db';
import { getCharacter, type Alignment } from '@/lib/characters';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { resolution } from '@/lib/characters/abilities/resolution';
import {
  automaticEffects, buildNightState, drunkAt, judgedAt, sourceNeeds, standingAt, type NightInput, type NightStep,
} from '@/lib/characters/abilities/state';
import type { DeathCause, EffectKind, Resolution } from '@/lib/characters/abilities/types';
import { actingCharacterFor, buildNightChecklist, type ChecklistStep, type NightSeat } from '@/lib/rules/nightChecklist';
import { nightFacts, type FactAction, type FactSeat, type NightFacts } from '@/lib/rules/nightFacts';
import { duskPromptFor } from '@/lib/rules/prompts';
import { loadCarriedEffects, writeEffect } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { autoSendInfoAtDawn, dropInfoForTheDeadAtDawn, recheckInfoAtDawn, stepInfoFor } from '@/server/nightInfo';
import { isUuid } from '@/server/sql';
import { hasOutOfDateStep } from '@/server/steps';

/** Doorbell channels to ring once the change is committed. Never sent back to the caller. */
export interface Rings {
  ring: string[];
}

export interface SnapshotSeat extends FactSeat {
  playerId: string;
  displayName: string;
  channelKey: string;
  drunkShownCharacterId: string | null;
  /** The phone asked for a real night choice (false: the decoy question). */
  realPrompt: boolean;
}

export interface NightGame {
  id: string;
  status: string;
  current_phase: string | null;
  st_channel_key: string;
  /** The table screen's doorbell channel: rung whenever something the whole room can see changes. */
  table_channel_key: string;
  play_mode: 'in_person' | 'online';
}

/** 'N3' → 3, 'D12' → 12. */
export function nightNumber(phase: string): number {
  return Number(phase.slice(1));
}

export async function lockNightGame(tx: Db, gameId: string): Promise<NightGame> {
  if (!isUuid(gameId)) throw new AppError('NOT_FOUND', 'Game not found');
  const { rows } = await tx.query<NightGame>(
    'select id, status, current_phase, st_channel_key, table_channel_key, play_mode::text as play_mode from games where id = $1 for update',
    [gameId],
  );
  if (!rows[0]) throw new AppError('NOT_FOUND', 'Game not found');
  return rows[0];
}

/** The game's current night phase, or INVALID_STATE. */
export function requireNight(game: NightGame): string {
  if (game.status !== 'in_progress' || !game.current_phase?.startsWith('N')) {
    throw new AppError('INVALID_STATE', 'It is not night');
  }
  return game.current_phase;
}

/** Every seat as it was at dusk of this night, in seat order. Empty before Dusk. */
export async function loadSnapshot(tx: Db, gameId: string, phase: string): Promise<SnapshotSeat[]> {
  const { rows } = await tx.query<{
    seat_id: string; seat_number: number; character_id: string; acting_character_id: string; alive_at_dusk: boolean;
    player_id: string; display_name: string; channel_key: string; drunk_shown_character_id: string | null; real_prompt: boolean;
  }>(
    `select np.seat_id, s.seat_number, np.character_id, np.acting_character_id, np.alive_at_dusk,
            s.player_id, p.display_name, s.channel_key, s.drunk_shown_character_id, np.record_as = 'night_action' as real_prompt
     from night_prompts np
     join seats s on s.id = np.seat_id
     join players p on p.id = s.player_id
     where np.game_id = $1 and np.phase = $2 and np.kind = 'dusk'
     order by s.seat_number`,
    [gameId, phase],
  );
  return rows.map(r => ({
    seatId: r.seat_id, seatNumber: r.seat_number, characterId: r.character_id, actingAs: r.acting_character_id,
    aliveAtDusk: r.alive_at_dusk, playerId: r.player_id, displayName: r.display_name, channelKey: r.channel_key,
    drunkShownCharacterId: r.drunk_shown_character_id, realPrompt: r.real_prompt,
  }));
}

export type LoadedAction = FactAction & {
  /** The night_actions row: a confirmed step's rows carry it as their step_action_id. */
  id: string;
  kind: 'dusk' | 'triggered';
  submittedAt: string;
  /** Set once the Storyteller has confirmed the step. */
  outcome: string | null;
  abilityWorked: boolean | null;
  /** What was suggested when the step was confirmed; null for a kill, and for rows from before steps had one. */
  prefillKey: string | null;
};

/** Tonight's submissions (as seat ids) and what they add up to. */
export async function loadFacts(
  tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[],
): Promise<{ facts: NightFacts; actions: LoadedAction[]; overrides: Record<string, boolean | null> }> {
  const seatOfPlayer = new Map(snapshot.map(s => [s.playerId, s.seatId]));
  const { rows } = await tx.query<{
    id: string; player_id: string; character_id_used: string; target_1_id: string | null; target_2_id: string | null;
    submitted_at: string; outcome: string | null; ability_worked: boolean | null; prefill_key: string | null;
  }>(
    `select id, player_id, character_id_used, target_1_id, target_2_id, submitted_at::text as submitted_at, outcome::text as outcome,
            ability_worked, prefill_key
     from night_actions where game_id = $1 and phase = $2 order by submitted_at`,
    [gameId, phase],
  );
  const actions: LoadedAction[] = rows.flatMap(r => {
    const seatId = seatOfPlayer.get(r.player_id);
    if (!seatId) return [];
    const targets = [r.target_1_id, r.target_2_id].filter((t): t is string => t !== null).map(t => seatOfPlayer.get(t) ?? t);
    return [{
      id: r.id,
      seatId,
      actingAs: r.character_id_used,
      targetSeatIds: targets,
      kind: getCharacter(r.character_id_used).wake === 'triggered' ? 'triggered' : 'dusk',
      submittedAt: r.submitted_at,
      outcome: r.outcome,
      abilityWorked: r.ability_worked,
      prefillKey: r.prefill_key,
    }];
  });
  const { rows: calls } = await tx.query<{ seat_id: string; st_poisoned: boolean | null }>(
    `select seat_id, st_poisoned from night_prompts where game_id = $1 and phase = $2 and kind = 'dusk' and st_poisoned is not null`,
    [gameId, phase],
  );
  const overrides = Object.fromEntries(calls.map(c => [c.seat_id, c.st_poisoned]));
  const facts = nightFacts(snapshot, actions.filter(a => a.kind === 'dusk'), overrides);
  return { facts, actions, overrides };
}

/** The seat that took over as the Demon (the Scarlet Woman) during the day before this night, if any. */
export async function becameDemonToday(tx: Db, gameId: string, night: number): Promise<string | null> {
  if (night < 2) return null;
  const { rows } = await tx.query<{ id: string; to_character_id: string | null }>(
    `select s.id, rc.to_character_id from role_changes rc join seats s on s.game_id = rc.game_id and s.player_id = rc.player_id
     where rc.game_id = $1 and rc.phase = $2 and rc.cause in ('scarlet_woman')`,
    [gameId, `D${night - 1}`],
  );
  return rows.find(r => r.to_character_id !== null && getCharacter(r.to_character_id).team === 'demon')?.id ?? null;
}

/** Whether someone was executed during the day before this night (for the Undertaker). */
export async function executedToday(tx: Db, gameId: string, night: number): Promise<boolean> {
  if (night < 2) return false;
  // An executed nomination counts even if the nominee was already dead; so does a Virgin trigger.
  const { rows } = await tx.query(
    `select 1 from nominations where game_id = $1 and phase = $2 and executed
     union all
     select 1 from deaths where game_id = $1 and phase = $2 and cause in ('execution', 'virgin_trigger')
     limit 1`,
    [gameId, `D${night - 1}`]);
  return rows.length > 0;
}

/** The Demon in play at dusk (the first seat whose real character is a Demon), or null. */
export function demonInPlay(snapshot: Pick<SnapshotSeat, 'characterId'>[]): string | null {
  return snapshot.find(s => getCharacter(s.characterId).team === 'demon')?.characterId ?? null;
}

/** Whether a character acts after the Demon in play on nights after the first. */
export function actsAfterDemon(characterId: string, demonCharacterId: string | null): boolean {
  if (demonCharacterId === null) return false;
  const order = getCharacter(characterId).otherNightOrder;
  const demon = getCharacter(demonCharacterId).otherNightOrder;
  return order !== null && demon !== null && order > demon;
}

/** Whether the Storyteller confirms this character's result in the kill box (the Imp). */
export function usesKillBox(characterId: string): boolean {
  return moduleOrNull(characterId)?.stepBox === 'kill';
}

// ---------------------------------------------------------------- the night as the state builder reads it
export interface LoadedStep extends NightStep {
  action: LoadedAction | null;
  /** The player has a choice to make tonight and has not made it yet. */
  waiting: boolean;
}

/** Tonight, ready for `buildNightState`, with the checklist it was built from. */
export interface LoadedNight extends NightInput {
  steps: LoadedStep[];
  checklist: ChecklistStep[];
  actions: LoadedAction[];
  /** For the kill box only (`suggestKill`); everything else reads the steps. */
  facts: NightFacts;
}

/** Reads a night in progress. `snapshot` must not be empty (the prompts have gone out). */
export async function loadNight(tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[]): Promise<LoadedNight> {
  const night = nightNumber(phase);
  const { facts, actions, overrides } = await loadFacts(tx, gameId, phase, snapshot);
  const saved = await savedResults(tx, gameId, phase, actions, snapshot);
  const { rows: [game] } = await tx.query<{ script_id: string }>('select script_id from games where id = $1', [gameId]);
  const checklist = buildNightChecklist({
    scriptId: game.script_id, night, playerCount: snapshot.length, seats: snapshot,
    executedToday: await executedToday(tx, gameId, night), becameDemonTodaySeatId: await becameDemonToday(tx, gameId, night),
  });
  const steps = checklist.flatMap((step): LoadedStep[] => {
    if (step.kind !== 'character') return [];
    const c = getCharacter(step.actingAs);
    const action = actions.find(a => a.seatId === step.seatId && a.actingAs === step.actingAs) ?? null;
    return [{
      seatId: step.seatId, actingAs: step.actingAs, order: (night === 1 ? c.firstNightOrder : c.otherNightOrder) ?? Number.POSITIVE_INFINITY,
      action, confirmed: action ? (saved.ofAction.get(action.id) ?? null) : null,
      waiting: !action && !!snapshot.find(s => s.seatId === step.seatId)?.realPrompt,
    }];
  });
  if (saved.byHand) addDeathsByHand(steps, saved.byHand, demonInPlay(snapshot));
  return {
    night, overrides, checklist, actions, facts, steps,
    seed: `${gameId}:${phase}`,
    seats: snapshot.map(s => ({
      seatId: s.seatId, seatNumber: s.seatNumber, characterId: s.characterId,
      shownCharacterId: s.actingAs !== s.characterId ? s.actingAs : null,
      alignment: saved.alignmentAtDusk.get(s.seatId) ?? getCharacter(s.characterId).defaultAlignment,
      aliveAtDusk: s.aliveAtDusk, alive: s.aliveAtDusk,
    })),
    carried: await loadCarriedEffects(tx, gameId, phase),
  };
}

/**
 * Deaths the Storyteller marked by hand have no step of their own. They take the Demon's place in
 * the order, right after it, so the characters who act later see them. On a night with no Demon
 * step (the first one, in most scripts) that is before the first character who acts after the
 * Demon on other nights.
 */
function addDeathsByHand(steps: LoadedStep[], confirmed: Resolution, demon: string | null): void {
  const demonAt = steps.findLastIndex(s => getCharacter(s.actingAs).team === 'demon');
  const laterAt = steps.findIndex(s => actsAfterDemon(s.actingAs, demon));
  const at = demonAt >= 0 ? demonAt + 1 : laterAt >= 0 ? laterAt : steps.length;
  // It belongs to no seat and no character, so looking up a seat's step never finds it.
  steps.splice(at, 0, { seatId: '', actingAs: '', order: steps[at - 1]?.order ?? 0, action: null, confirmed, waiting: false });
}

/** What tonight's confirmed steps saved, read back from their rows, and what has no step: deaths marked by hand. */
async function savedResults(tx: Db, gameId: string, phase: string, actions: LoadedAction[], snapshot: SnapshotSeat[]): Promise<{
  ofAction: Map<string, Resolution>; byHand: Resolution | null; alignmentAtDusk: Map<string, Alignment>;
}> {
  const seatOfPlayer = new Map(snapshot.map(s => [s.playerId, s.seatId]));
  const seatOf = (playerId: string | null) => (playerId ? (seatOfPlayer.get(playerId) ?? null) : null);
  const ofAction = new Map<string, Resolution>();
  for (const a of actions) if (a.outcome !== null) ofAction.set(a.id, resolution(a.outcome, { abilityWorked: a.abilityWorked ?? true }));
  // A kill the code before steps wrote has no step either: it stands at the same point of the night.
  const byHand = resolution('recorded');
  const resultOf = (stepActionId: string | null) => (stepActionId === null ? byHand : ofAction.get(stepActionId));

  const { rows: deaths } = await tx.query<{
    player_id: string; cause: DeathCause; caused_by_player_id: string | null; source_character_id: string | null; step_action_id: string | null;
  }>(
    `select player_id, cause::text as cause, caused_by_player_id, source_character_id, step_action_id
     from deaths where game_id = $1 and phase = $2`, [gameId, phase]);
  for (const d of deaths) {
    resultOf(d.step_action_id)?.deaths.push({
      seatId: seatOf(d.player_id)!, cause: d.cause, sourceCharacterId: d.source_character_id ?? '', sourceSeatId: seatOf(d.caused_by_player_id),
    });
  }

  const { rows: live } = await tx.query<{ id: string; current_alignment: Alignment | null }>(
    'select id, current_alignment from seats where game_id = $1', [gameId]);
  const alignmentAtDusk = new Map(live.flatMap(s => (s.current_alignment ? [[s.id, s.current_alignment] as const] : [])));
  const { rows: changes } = await tx.query<{
    player_id: string; from_character_id: string; from_alignment: Alignment | null; to_character_id: string; to_alignment: Alignment;
    cause: Resolution['roleChangeCause']; step_action_id: string | null;
  }>(
    `select player_id, from_character_id, from_alignment, to_character_id, to_alignment, cause::text as cause, step_action_id
     from role_changes where game_id = $1 and phase = $2`, [gameId, phase]);
  for (const c of changes) {
    const seatId = seatOf(c.player_id)!;
    if (c.from_alignment && c.from_character_id === snapshot.find(s => s.seatId === seatId)!.characterId) alignmentAtDusk.set(seatId, c.from_alignment);
    const result = resultOf(c.step_action_id);
    if (!result) continue;
    result.roleChanges.push({ seatId, toCharacterId: c.to_character_id, toAlignment: c.to_alignment });
    result.roleChangeCause = c.cause;
  }

  // Only confirmed steps write the rest (dawn adds its own effect rows, after which the night is over).
  if (ofAction.size > 0) {
    const { rows: effects } = await tx.query<{
      player_id: string; effect: EffectKind; ends_phase: string | null; source_player_id: string | null; source_character_id: string | null; step_action_id: string;
    }>(
      `select player_id, effect::text as effect, ends_phase, source_player_id, source_character_id, step_action_id
       from status_effects where game_id = $1 and phase = $2 and step_action_id is not null`, [gameId, phase]);
    for (const e of effects) {
      ofAction.get(e.step_action_id)?.effects.push({
        seatId: seatOf(e.player_id)!, effect: e.effect, sourceSeatId: seatOf(e.source_player_id), sourceCharacterId: e.source_character_id,
        endsPhase: e.ends_phase, ...sourceNeeds(e.source_character_id, e.effect),
      });
    }
    const { rows: revivals } = await tx.query<{ player_id: string; step_action_id: string }>(
      'select player_id, step_action_id from revivals where game_id = $1 and phase = $2 and step_action_id is not null', [gameId, phase]);
    for (const v of revivals) ofAction.get(v.step_action_id)?.revivals.push({ seatId: seatOf(v.player_id)! });
    for (const i of await stepInfoFor(tx, gameId, phase)) ofAction.get(i.stepActionId)?.infoFor.push({ seatId: i.seatId, draft: i.draft });
  }
  return { ofAction, byHand: byHand.deaths.length || byHand.roleChanges.length ? byHand : null, alignmentAtDusk };
}

async function startPhase(tx: Db, gameId: string, from: string, to: string): Promise<void> {
  await tx.query('update phases set ended_at = now() where game_id = $1 and phase = $2', [gameId, from]);
  const { rows: [{ alive }] } = await tx.query<{ alive: number }>(
    'select count(*)::int as alive from seats where game_id = $1 and is_alive', [gameId]);
  await tx.query('insert into phases (game_id, phase, alive_count_at_start) values ($1, $2, $3)', [gameId, to, alive]);
  await tx.query('update games set current_phase = $2 where id = $1', [gameId, to]);
}

async function everyone(tx: Db, game: NightGame): Promise<string[]> {
  const { rows } = await tx.query<{ channel_key: string }>(
    'select channel_key from seats where game_id = $1 order by seat_number', [game.id]);
  return [...rows.map(r => r.channel_key), game.st_channel_key, game.table_channel_key];
}

/** The ST's Dusk: every seat gets exactly one prompt, all at once. */
export async function openNight(db: Db, gameId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');

    let phase: string;
    if (game.current_phase === 'N1') {
      const { rows } = await tx.query(`select 1 from night_prompts where game_id = $1 and phase = 'N1' limit 1`, [gameId]);
      if (rows.length) throw new AppError('INVALID_STATE', 'The night has already begun');
      phase = 'N1';
    } else if (game.current_phase.startsWith('D')) {
      phase = `N${nightNumber(game.current_phase) + 1}`;
      await startPhase(tx, gameId, game.current_phase, phase);
      // The day is over, and so is its timer.
      await tx.query('update games set day_timer_ends_at = null where id = $1', [gameId]);
    } else {
      throw new AppError('INVALID_STATE', 'The night has already begun');
    }
    const night = nightNumber(phase);

    const becameDemonTodaySeatId = await becameDemonToday(tx, gameId, night);

    const { rows: seats } = await tx.query<{
      id: string; current_character_id: string; drunk_shown_character_id: string | null; is_alive: boolean;
    }>(
      'select id, current_character_id, drunk_shown_character_id, is_alive from seats where game_id = $1 order by seat_number',
      [gameId],
    );
    for (const s of seats) {
      const seat: NightSeat = {
        seatId: s.id, characterId: s.current_character_id, drunkShownCharacterId: s.drunk_shown_character_id, aliveAtDusk: s.is_alive,
      };
      const prompt = duskPromptFor(seat, night, becameDemonTodaySeatId);
      await tx.query(
        `insert into night_prompts (game_id, phase, seat_id, kind, character_id, acting_character_id, alive_at_dusk,
                                    title, header, choose_count, allow_self, record_as)
         values ($1, $2, $3, 'dusk', $4, $5, $6, $7, $8, $9, $10, $11)`,
        [gameId, phase, s.id, s.current_character_id, actingCharacterFor(seat).id, s.is_alive,
          prompt.title, prompt.header, prompt.count, prompt.allowSelf, prompt.recordAs],
      );
    }
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'night_opened' });
    return { ring: await everyone(tx, game) };
  });
}

/**
 * The dawn release: every seat gets its card at the same moment. A Minion who became the Imp
 * tonight learns it; sent info is released; everyone else gets "Nothing new for you tonight".
 */
async function releaseDawnCards(tx: Db, gameId: string, phase: string): Promise<void> {
  // Written as a sentence so it looks like every other dawn card (a role token would stand out).
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_text, info_is_true, released_at)
     select rc.game_id, rc.phase, rc.player_id, 'role_reminder', rc.to_character_id,
            'You are now the ' || c.name || '. ' || c.ability_text, 'true', now()
     from role_changes rc join characters c on c.id = rc.to_character_id
     where rc.game_id = $1 and rc.phase = $2 and rc.cause = 'starpass'`,
    [gameId, phase]);
  await tx.query(
    'update info_given set released_at = now() where game_id = $1 and phase = $2 and released_at is null',
    [gameId, phase]);
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, info_text, released_at)
     select s.game_id, $2::text, s.player_id, 'nothing', 'Nothing new for you tonight.', now()
     from seats s
     where s.game_id = $1 and not exists (
       select 1 from info_given i
       where i.game_id = s.game_id and i.phase = $2::text and i.player_id = s.player_id
         -- Only a card released by this dawn counts. Anything shown earlier tonight (the
         -- Ravenkeeper's answer, a re-sent role) doesn't, so every phone still lights up now.
         and i.released_at = now()
     )`,
    [gameId, phase]);
}

/** The ST's Dawn: records tonight's effects, closes the prompts and starts the day. */
export async function dawn(db: Db, gameId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const snapshot = await loadSnapshot(tx, gameId, phase);
    if (snapshot.length === 0) throw new AppError('INVALID_STATE', 'Send the night prompts (Dusk) first');
    const night = await loadNight(tx, gameId, phase, snapshot);
    if (hasOutOfDateStep(night)) throw new AppError('INVALID_STATE', 'Check the steps marked out of date');
    const players = new Map(snapshot.map(s => [s.seatId, s.playerId]));

    for (const a of night.actions) {
      const step = night.steps.findIndex(s => s.action?.id === a.id);
      const state = buildNightState(night, step >= 0 ? judgedAt(night.steps, step) : night.steps.length);
      const stood = standingAt(state, a.seatId);
      await tx.query(
        'update night_actions set was_poisoned = $2, was_drunk = $3, ability_worked = coalesce(ability_worked, $4) where id = $1',
        [a.id, stood.poisonedBy !== null, drunkAt(state, a.seatId), stood.worked],
      );
    }

    // Confirmed steps saved their effects already. What is left is what each choice did by itself
    // (even if its source died later tonight) and the Storyteller's own poison calls.
    const automatic = automaticEffects(night);
    const save = (seatId: string, effect: EffectKind, from: Pick<Parameters<typeof writeEffect>[1], 'endsPhase' | 'sourcePlayerId' | 'sourceCharacterId' | 'stepActionId'>) =>
      writeEffect(tx, { gameId, phase, playerId: players.get(seatId)!, effect, ...from });
    for (const { effect: e, step } of automatic) {
      await save(e.seatId, e.effect, {
        endsPhase: e.endsPhase ?? null, sourcePlayerId: players.get(e.sourceSeatId ?? '') ?? null, sourceCharacterId: e.sourceCharacterId, stepActionId: step.action!.id,
      });
    }
    for (const [seatId, poisoned] of Object.entries(night.overrides)) {
      if (!poisoned || automatic.some(a => a.effect.effect === 'poisoned' && a.effect.seatId === seatId)) continue;
      await save(seatId, 'poisoned', { endsPhase: null, sourcePlayerId: null, sourceCharacterId: null, stepActionId: null });
    }

    await tx.query(
      'update night_prompts set closed_at = now() where game_id = $1 and phase = $2 and closed_at is null',
      [gameId, phase],
    );
    await dropInfoForTheDeadAtDawn(tx, gameId, phase, snapshot);
    await autoSendInfoAtDawn(tx, gameId, phase, snapshot);
    await recheckInfoAtDawn(tx, gameId, phase);
    await releaseDawnCards(tx, gameId, phase);
    await startPhase(tx, gameId, phase, `D${nightNumber(phase)}`);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'dawn' });
    return { ring: await everyone(tx, game) };
  });
}
