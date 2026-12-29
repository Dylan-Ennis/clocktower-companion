/**
 * Reading a night in progress: the game row, the seats as they were at dusk, what the players
 * chose, what the Storyteller confirmed, and all of it together as the state builder reads it
 * (`loadNight`). Nothing here changes a night. night.ts, nightInfo.ts and steps.ts all build on
 * this file, so it imports none of them.
 */
import type { Db } from '@/server/db';
import { abilityGrants, type AbilityGrant } from '@/server/travellerAbilityState';
import { characterNightOrder, getCharacter, type Alignment } from '@/lib/characters';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { resolution } from '@/lib/characters/abilities/resolution';
import { sourceNeeds, type NightInput, type NightStep } from '@/lib/characters/abilities/state';
import type { ActiveEffect, DayEvents, DeathCause, EffectKind, NightState, Resolution, WakeContext } from '@/lib/characters/abilities/types';
import type { InfoDraft } from '@/lib/rules/info';
import { starpassCandidates, suggestKill } from '@/lib/rules/kill';
import { buildNightChecklist, gainedOrder, nightOrderFor, type ChecklistStep, type GainedTurn, type WakeFacts } from '@/lib/rules/nightChecklist';
import { nightFacts, type FactAction, type FactSeat, type NightFacts } from '@/lib/rules/nightFacts';
import { appearsDeadSql, DEATH_STANDS_SQL, loadCarriedEffects, stepOrder } from '@/server/effects';
import { AppError } from '@/server/errors';
import { isUuid } from '@/server/sql';

/** Doorbell channels to ring once the change is committed. Never sent back to the caller. */
export interface Rings {
  ring: string[];
}

export const promptKinds = ['dusk', 'triggered', 'repeat', 'after_swap'] as const;
export type PromptKind = typeof promptKinds[number];

/** The ordinary and triggered prompts share the original key. Extra turns have their own keys. */
export function actionPhaseColumn(kind: PromptKind) {
  if (kind === 'after_swap') return 'after_swap_phase';
  return kind === 'repeat' ? 'repeat_phase' : 'phase';
}

export interface SnapshotSeat extends FactSeat, AbilityGrant {
  playerId: string;
  displayName: string;
  channelKey: string;
  drunkShownCharacterId: string | null;
  /** The phone asked for a real night choice (false: the decoy question). */
  realPrompt: boolean;
  /** Dead for everyone at the table since before this night, though really alive then. */
  looksDead: boolean;
  /** They have answered their dusk prompt. */
  answered: boolean;
}

export interface NightGame {
  id: string;
  status: string;
  current_phase: string | null;
  script_id: string;
  custom_role_ids: string[] | null;
  player_count: number;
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
    'select id, status, current_phase, script_id, custom_role_ids, player_count, st_channel_key, table_channel_key, play_mode::text as play_mode from games where id = $1 for update',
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

/** Dusk stays open even when none of the original prompt recipients are still seated. */
export async function duskWasSent(tx: Db, gameId: string, phase: string): Promise<boolean> {
  const { rows: [row] } = await tx.query<{ sent: boolean }>(
    `select exists (select 1 from night_prompts where game_id = $1 and phase = $2 and kind = 'dusk')
         or exists (select 1 from events where game_id = $1 and phase = $2 and type = 'night_opened') as sent`,
    [gameId, phase],
  );
  return row.sent;
}

/** Every seat as it was at dusk of this night, in seat order. Empty before Dusk. */
export async function loadSnapshot(tx: Db, gameId: string, phase: string): Promise<SnapshotSeat[]> {
  const { rows } = await tx.query<{
    seat_id: string; seat_number: number; character_id: string; acting_character_id: string; alive_at_dusk: boolean;
    player_id: string; display_name: string; channel_key: string; drunk_shown_character_id: string | null; real_prompt: boolean; looks_dead: boolean; answered: boolean;
    traveller_type: string | null;
  }>(
    `select np.seat_id, s.seat_number, np.character_id, np.acting_character_id, np.alive_at_dusk,
            s.player_id, p.display_name, s.channel_key, s.drunk_shown_character_id, np.record_as = 'night_action' as real_prompt,
            np.submitted_at is not null as answered, s.traveller_type,
            ${appearsDeadSql('s', 'at_dusk')} as looks_dead
     from night_prompts np
     join seats s on s.id = np.seat_id
     join players p on p.id = s.player_id
     where np.game_id = $1 and np.phase = $2 and np.kind = 'dusk'
       and (s.traveller_departed_at is null or np.phase <> (select current_phase from games where id = $1))
     order by s.seat_number`,
    [gameId, phase],
  );
  const grants = await abilityGrants(tx, gameId, phase, rows.map(s => ({ seatId: s.seat_id, characterId: s.character_id, travellerType: s.traveller_type })), true);
  return rows.map(r => ({
    seatId: r.seat_id, seatNumber: r.seat_number, characterId: r.character_id, actingAs: r.acting_character_id,
    aliveAtDusk: r.alive_at_dusk, playerId: r.player_id, displayName: r.display_name, channelKey: r.channel_key,
    drunkShownCharacterId: r.drunk_shown_character_id, realPrompt: r.real_prompt, looksDead: r.looks_dead, answered: r.answered,
    ...grants.get(r.seat_id),
  }));
}

export type LoadedAction = FactAction & {
  /** The night_actions row: a confirmed step's rows carry it as their step_action_id. */
  id: string;
  kind: PromptKind;
  submittedAt: string;
  /** Set once the Storyteller has confirmed the step. */
  outcome: string | null;
  abilityWorked: boolean | null;
  /** The character whose ability stopped it, as confirmed. */
  blockedBy: string | null;
  /** What was suggested when the step was confirmed, if the row recorded it. */
  prefillKey: string | null;
  /** The Mayor's alternate target, even if that player survived the redirect. */
  redirectSeatId?: string;
};

/**
 * Tonight's submissions (as seat ids) and what they add up to, and what each seat chose last night
 * (leaving out a choice the Storyteller confirmed as having no effect, or made while exorcised).
 */
export async function loadFacts(
  tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[],
): Promise<{ facts: NightFacts; actions: LoadedAction[]; overrides: Record<string, boolean | null>; lastNight: NonNullable<NightState['lastNight']> }> {
  const seatOfPlayer = new Map(snapshot.map(s => [s.playerId, s.seatId]));
  const { rows } = await tx.query<{
    id: string; phase: string; was_exorcised: boolean; player_id: string; character_id_used: string; target_1_id: string | null; target_2_id: string | null; target_3_id: string | null;
    target_character_id: string | null; submitted_at: string; outcome: string | null; ability_worked: boolean | null; blocked_by_character_id: string | null; prefill_key: string | null;
    ability_repeat: boolean; after_swap: boolean;
  }>(
    `select a.id, coalesce(a.phase, a.repeat_phase, a.after_swap_phase) as phase, a.player_id, a.character_id_used, a.target_1_id, a.target_2_id, a.target_3_id, a.target_character_id,
            a.submitted_at::text as submitted_at, a.outcome::text as outcome, a.ability_worked, a.blocked_by_character_id, a.prefill_key,
            a.repeat_phase is not null as ability_repeat, a.after_swap_phase is not null as after_swap,
            exists (select 1 from status_effects e where e.game_id = a.game_id and e.player_id = a.player_id
                    and e.phase = coalesce(a.phase, a.repeat_phase, a.after_swap_phase)
                    and e.effect = 'exorcised') as was_exorcised
     from night_actions a where a.game_id = $1 and (a.phase in ($2, $3) or a.repeat_phase in ($2, $3) or a.after_swap_phase in ($2, $3))
     order by a.submitted_at`,
    [gameId, phase, `N${nightNumber(phase) - 1}`],
  );
  const targetPlayersOf = (r: (typeof rows)[number]) =>
    [r.target_1_id, r.target_2_id, r.target_3_id].filter((t): t is string => t !== null);
  const lastNight = rows.flatMap(r => {
    const seatId = seatOfPlayer.get(r.player_id);
    return seatId && r.phase !== phase && r.ability_worked !== false && !r.was_exorcised
      ? [{ seatId, actingAs: r.character_id_used, targetSeatIds: targetPlayersOf(r).map(t => seatOfPlayer.get(t) ?? t) }] : [];
  });
  const actions: LoadedAction[] = rows.filter(r => r.phase === phase).flatMap(r => {
    const seatId = seatOfPlayer.get(r.player_id);
    if (!seatId) return [];
    return [{
      id: r.id,
      seatId,
      actingAs: r.character_id_used,
      // Resolve current actions against the live snapshot. The original choice remains in night_actions.
      targetSeatIds: targetPlayersOf(r).flatMap(t => seatOfPlayer.get(t) ?? []),
      targetCharacterId: r.target_character_id,
      kind: r.after_swap ? 'after_swap' : r.ability_repeat ? 'repeat' : getCharacter(r.character_id_used).wake === 'triggered' ? 'triggered' : 'dusk',
      submittedAt: r.submitted_at,
      outcome: r.outcome,
      abilityWorked: r.ability_worked,
      blockedBy: r.blocked_by_character_id,
      prefillKey: r.prefill_key,
    }];
  });
  const { rows: calls } = await tx.query<{ seat_id: string; st_poisoned: boolean | null }>(
    `select seat_id, st_poisoned from night_prompts where game_id = $1 and phase = $2 and kind = 'dusk' and st_poisoned is not null`,
    [gameId, phase],
  );
  const seatsAtDusk = new Set(snapshot.map(s => s.seatId));
  const overrides = Object.fromEntries(calls.filter(c => seatsAtDusk.has(c.seat_id)).map(c => [c.seat_id, c.st_poisoned]));
  const facts = nightFacts(snapshot, actions.filter(a => a.kind === 'dusk'), overrides);
  return { facts, actions, overrides, lastNight };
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

/** Whether there was an execution during the day before this night, including an execution of the dead. */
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

/** Everything a character's `wakes` may ask about: the day before this night, and the deaths of this night so far. */
export async function loadWakeFacts(tx: Db, gameId: string, night: number): Promise<Required<Omit<WakeFacts, 'carried'>>> {
  const { rows } = await tx.query<{
    kind: 'death' | 'ability'; phase: string; seat_id: string; character_id: string; what: string; target_seat_id: string | null;
  }>(
    `select 'death' as kind, d.phase, s.id as seat_id, s.current_character_id as character_id, d.cause::text as what, null::uuid as target_seat_id, d.created_at, d.id
     from deaths d join seats s on s.game_id = d.game_id and s.player_id = d.player_id
     where d.game_id = $1 and d.phase in ($2, $3)
     union all
     select 'ability', a.phase, s.id, a.character_id, a.result::text, t.id, null, a.id
     from day_abilities a join seats s on s.game_id = a.game_id and s.player_id = a.player_id
     left join seats t on t.game_id = a.game_id and t.player_id = a.target_id
     where a.game_id = $1 and a.phase = $2
     order by created_at, id`,
    [gameId, `D${night - 1}`, `N${night}`]);
  const deaths = rows.filter(r => r.kind === 'death').map(r => ({ ...r, cause: r.what as DeathCause }));
  const today: DayEvents = {
    // A Demon kill saved by day is last night's, marked late: the day itself may have been quiet.
    deaths: deaths.filter(d => d.phase.startsWith('D') && d.cause !== 'demon_kill')
      .map(d => ({ seatId: d.seat_id, characterId: d.character_id, team: getCharacter(d.character_id).team, cause: d.cause })),
    dayAbilities: rows.filter(r => r.kind === 'ability')
      .map(r => ({ seatId: r.seat_id, characterId: r.character_id, targetSeatId: r.target_seat_id, result: r.what })),
  };
  const tonightDeaths: WakeContext['tonightDeaths'] = deaths.filter(d => d.phase.startsWith('N')).map(d => ({ seatId: d.seat_id, cause: d.cause }));
  return {
    executedToday: await executedToday(tx, gameId, night), becameDemonTodaySeatId: await becameDemonToday(tx, gameId, night), today, tonightDeaths,
  };
}

/** The Demon in play at dusk (the first seat whose real character is a Demon), or null. */
export function demonInPlay(snapshot: Pick<SnapshotSeat, 'characterId'>[]): string | null {
  return snapshot.find(s => getCharacter(s.characterId).team === 'demon')?.characterId ?? null;
}

/** Whether a character acts after the Demon in play on nights after the first. */
export function actsAfterDemon(characterId: string, demonCharacterId: string | null, scriptId?: string): boolean {
  if (demonCharacterId === null) return false;
  const order = characterNightOrder(getCharacter(characterId), 2, scriptId);
  const demon = characterNightOrder(getCharacter(demonCharacterId), 2, scriptId);
  return order !== null && demon !== null && order > demon;
}

/**
 * The one rule for where a death with no step of its own stands in its night, on the scale of the
 * night order (a step stands at its character's number). A death by a character's own ability
 * stands right after that character's place (the Tinker). Any other was marked by hand: right
 * after the Demon's place, so the characters who act later know of it. On a night the Demon in
 * play has no place in (the first one, in most scripts) that is just before the first character
 * who acts after the Demon on other nights. `seats`: that night's, as they were at dusk. Within a
 * day nothing has a place, so it is the same for all.
 */
export function placeWithoutStep(phase: string, sourceCharacterId: string | null, seats: Pick<SnapshotSeat, 'characterId' | 'actingAs'>[], scriptId?: string): number {
  if (!phase.startsWith('N')) return 0;
  const orderOf = (characterId: string) => characterNightOrder(getCharacter(characterId), nightNumber(phase), scriptId);
  const own = sourceCharacterId ? orderOf(sourceCharacterId) : null;
  if (own !== null) return own + 0.5;
  const demon = demonInPlay(seats);
  const demons = demon === null ? null : orderOf(demon);
  if (demons !== null) return demons + 0.5;
  const later = seats.filter(s => actsAfterDemon(s.actingAs, demon, scriptId)).flatMap(s => orderOf(s.actingAs) ?? []);
  return later.length ? Math.min(...later) - 0.5 : Number.MAX_SAFE_INTEGER;
}

/** Whether the Storyteller confirms this character's result in the kill box (the Imp). */
export function usesKillBox(characterId: string): boolean {
  return moduleOrNull(characterId)?.stepBox === 'kill';
}

/** Whether this character is woken to choose because they died tonight (the Ravenkeeper). */
export function wakesOnDeath(characterId: string): boolean {
  return !!characterId && getCharacter(characterId).trigger === 'died_tonight'; // '' is a step of nobody's
}

// ---------------------------------------------------------------- the night as the state builder reads it
export interface LoadedStep extends NightStep {
  action: LoadedAction | null;
  /** A turn gained during the night (`ChecklistStep.afterSwap`): its action has a place of its own. */
  afterSwap?: true;
  /** The player has a choice to make tonight and has not made it yet. (A step confirmed without it has an action all the same.) */
  waiting: boolean;
}

/** Tonight, ready for `buildNightState`, with the checklist it was built from. */
export interface LoadedNight extends NightInput {
  scriptId: string;
  steps: LoadedStep[];
  checklist: ChecklistStep[];
  actions: LoadedAction[];
  /** For the kill box only (`suggestKill`); everything else reads the steps. */
  facts: NightFacts;
}

/** A death already recorded by hand resolves the attack on that seat. */
export function needsImpRuling(night: LoadedNight): boolean {
  if (night.scriptId !== 'trouble-brewing') return false;
  const imp = night.actions.find(a => usesKillBox(a.actingAs) && !a.outcome);
  return !!imp && !night.steps.some(s => s.confirmed?.deaths.some(d => d.seatId === imp.targetSeatIds[0]));
}

/** The kill box and Dawn use the same dusk seats and current choices, even after a confirmed starpass. */
export function impKillPlan(night: LoadedNight, snapshot: SnapshotSeat[], action: LoadedAction, redirectSeatId: string | null | undefined = action.redirectSeatId) {
  const target = action.targetSeatIds[0];
  const suggestion = suggestKill(action.seatId, target, snapshot, night.facts);
  const starpassSeatIds = target === action.seatId && suggestion.outcome === 'kill_succeeded'
    ? starpassCandidates(snapshot, action.seatId, night.facts.worked) : [];
  const redirected = suggestion.mayorTargeted && redirectSeatId
    ? suggestKill(action.seatId, redirectSeatId, snapshot, night.facts) : null;
  const key = JSON.stringify({ suggestion, starpassSeatIds, ...(redirected && { redirected }) });
  const outOfDate = action.prefillKey !== null && action.prefillKey !== key;
  // The Ravenkeeper can survive because the attack was blocked or because a poisoned Mayor can no longer redirect it.
  const result = redirected ?? suggestion;
  const victim = outOfDate && night.scriptId === 'trouble-brewing'
    ? night.steps.find(s => s.action?.id === action.id)?.confirmed?.deaths[0]?.seatId : undefined;
  const raven = snapshot.find(s => s.seatId === victim && wakesOnDeath(s.actingAs) && s.seatId !== result.diedSeatId);
  const ravenkeeperCorrection = raven && {
    raven,
    kill: {
      outcome: result.outcome, diedSeatId: result.diedSeatId, newImpSeatId: null,
      ...(redirected && { redirectSeatId: raven.seatId }),
    },
  };
  return { suggestion, starpassSeatIds, redirected, key, outOfDate, ravenkeeperCorrection };
}

/** Reads a night in progress. `snapshot` must not be empty (the prompts have gone out). */
export async function loadNight(tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[]): Promise<LoadedNight> {
  const night = nightNumber(phase);
  const { facts, actions, overrides, lastNight } = await loadFacts(tx, gameId, phase, snapshot);
  const { rows: [game] } = await tx.query<{ script_id: string; player_count: number; custom_role_ids: string[] | null }>(
    'select script_id, player_count, custom_role_ids from games where id = $1', [gameId]);
  const saved = await savedResults(tx, gameId, phase, actions, snapshot, game.script_id);
  const imp = actions.find(a => usesKillBox(a.actingAs) && a.outcome && a.kind !== 'repeat');
  if (imp?.outcome === 'mayor_redirect') {
    imp.redirectSeatId = saved.ofAction.get(imp.id)?.deaths[0]?.seatId;
  } else if (imp && !saved.ofAction.get(imp.id)?.deaths.length && imp.outcome !== 'poisoned_no_effect') {
    const { rows: [last] } = await tx.query<{ target: string | null }>(
      `select payload->>'redirectSeatId' as target from events
       where game_id = $1 and phase = $2 and type = 'kill_confirmed' order by id desc limit 1`, [gameId, phase]);
    if (last?.target) imp.redirectSeatId = last.target;
  }
  const carried = await loadCarriedEffects(tx, gameId, phase);
  const wakeFacts = { ...(await loadWakeFacts(tx, gameId, night)), carried };
  const seatsById = new Map(snapshot.map(s => [s.seatId, s]));
  const revivedBeforeTurn = new Set<string>();
  for (const a of actions) {
    const revivals = saved.ofAction.get(a.id)?.revivals;
    if (!revivals?.length) continue;
    const source = seatsById.get(a.seatId)!;
    const at = nightOrderFor(source.characterId, getCharacter(a.actingAs), night, game.script_id);
    for (const { seatId } of revivals) {
      const target = seatsById.get(seatId);
      if (!target) continue;
      const turn = nightOrderFor(target.characterId, getCharacter(target.actingAs), night, game.script_id);
      if (at !== null && turn !== null && at < turn) revivedBeforeTurn.add(seatId);
    }
  }
  const demonSwaps = actions.flatMap(a => {
    if (!moduleOrNull(a.actingAs)?.swapsWithDemon) return [];
    const change = saved.ofAction.get(a.id)?.roleChanges.find(c => c.seatId === a.seatId && getCharacter(c.toCharacterId).team === 'demon');
    return change ? [{ formerDemon: a.targetSeatIds[0], newDemon: a.seatId, characterId: change.toCharacterId, repeated: a.kind === 'repeat' }] : [];
  });
  const gainedTurns = actions.flatMap((a): GainedTurn[] => {
    const result = saved.ofAction.get(a.id);
    if (!result?.abilityWorked) return [];
    const ability = moduleOrNull(a.actingAs);
    if (ability?.borrowsAbility && a.targetCharacterId) {
      return [{ seatId: a.seatId, characterId: a.actingAs, actingAs: a.targetCharacterId, source: a.actingAs }];
    }
    if (ability?.changesCharacter) {
      return result.roleChanges.map(c => ({ seatId: c.seatId, characterId: c.toCharacterId, actingAs: c.toCharacterId, source: a.actingAs }));
    }
    return [];
  });
  const checklist = buildNightChecklist({
    scriptId: game.script_id, customRoleIds: game.custom_role_ids, night, playerCount: game.player_count, seats: snapshot, revivedBeforeTurn,
    confirmed: actions.filter(a => a.outcome !== null), demonSwaps, gainedTurns, ...wakeFacts,
  });
  const extraPrompts = demonSwaps.length || gainedTurns.length || snapshot.some(s => s.repeatAbility)
    ? (await tx.query<{ seat_id: string; kind: PromptKind; submitted_at: string | null }>(
      `select seat_id, kind, submitted_at from night_prompts
       where game_id = $1 and phase = $2 and kind in ('repeat', 'after_swap') and closed_at is null`, [gameId, phase])).rows
    : [];
  const steps = checklist.flatMap((step): LoadedStep[] => {
    if (step.kind !== 'character') return [];
    const kind = step.afterSwap ? 'after_swap' : step.repeat ? 'repeat' : step.trigger ? 'triggered' : 'dusk';
    const action = actions.find(a => a.seatId === step.seatId && a.actingAs === step.actingAs && a.kind === kind) ?? null;
    const seat = seatsById.get(step.seatId);
    const extra = extraPrompts.find(p => p.seat_id === step.seatId && p.kind === kind);
    const gained = (step.afterSwap || step.repeat) && gainedTurns.find(t => t.seatId === step.seatId && t.actingAs === step.actingAs);
    const order = gained ? gainedOrder(gained, night, game.script_id) : nightOrderFor(step.characterId, getCharacter(step.actingAs), night, game.script_id);
    return [{
      seatId: step.seatId, actingAs: step.actingAs, order: order ?? Number.POSITIVE_INFINITY,
      action, confirmed: action ? (saved.ofAction.get(action.id) ?? null) : null,
      ...(action?.abilityWorked && action.targetCharacterId && moduleOrNull(step.actingAs)?.borrowsAbility
        ? { gainedAbility: action.targetCharacterId } : {}),
      ...(step.repeat ? { repeat: true } : {}),
      ...(step.afterSwap ? { afterSwap: true as const } : {}),
      ...(action && saved.revivalEffects.has(action.id) ? { revivalEffects: saved.revivalEffects.get(action.id)! } : {}),
      waiting: step.repeat || step.afterSwap ? !!extra && !extra.submitted_at : !!seat?.realPrompt && !seat.answered,
    }];
  });
  if (saved.byHand) addDeathsByHand(steps, saved.byHand, phase, snapshot, game.script_id);
  return {
    scriptId: game.script_id, night, overrides, checklist, actions, facts, steps, lastNight, carried, today: wakeFacts.today,
    seed: `${gameId}:${phase}`,
    seats: snapshot.map(s => {
      const alignment = saved.alignmentAtDusk.get(s.seatId) ?? getCharacter(s.characterId).defaultAlignment;
      return {
        seatId: s.seatId, seatNumber: s.seatNumber, characterId: s.characterId,
        abilityCharacterId: s.abilityCharacterId, regainedAbility: s.regainedAbility, repeatAbility: s.repeatAbility,
        retainedBy: s.retainedBy, deathChoice: s.deathChoice,
        gainedTonight: s.gainedTonight,
        shownCharacterId: s.actingAs !== s.characterId ? s.actingAs : null,
        alignment, alignmentAtDusk: alignment, aliveAtDusk: s.aliveAtDusk, alive: s.aliveAtDusk,
      };
    }),
  };
}

/** Puts what was saved tonight without a step among the steps, each death at its place (`placeWithoutStep`), with what it left. */
function addDeathsByHand(steps: LoadedStep[], saved: Resolution, phase: string, snapshot: SnapshotSeat[], scriptId: string): void {
  const byHand = placeWithoutStep(phase, null, snapshot, scriptId);
  const deaths = saved.deaths.map(d => ({ d, at: placeWithoutStep(phase, d.sourceCharacterId || null, snapshot, scriptId) }));
  const effects = saved.effects.map(e => ({ e, at: deaths.find(({ d }) => d.seatId === e.seatId)?.at ?? byHand }));
  for (const at of new Set([...deaths.map(d => d.at), ...(saved.roleChanges.length ? [byHand] : [])])) {
    const confirmed = {
      ...saved, deaths: deaths.filter(x => x.at === at).map(x => x.d), effects: effects.filter(x => x.at === at).map(x => x.e),
      roleChanges: at === byHand ? saved.roleChanges : [],
    };
    const next = steps.findIndex(s => s.order > at);
    // It belongs to no seat and no character, so looking up a seat's step never finds it.
    steps.splice(next < 0 ? steps.length : next, 0, { seatId: '', actingAs: '', order: at, action: null, confirmed, waiting: false });
  }
}

/** What tonight's confirmed steps saved, read back from their rows, and what has no step: deaths marked by hand, with what they left. */
async function savedResults(tx: Db, gameId: string, phase: string, actions: LoadedAction[], snapshot: SnapshotSeat[], scriptId: string): Promise<{
  ofAction: Map<string, Resolution>; byHand: Resolution | null; alignmentAtDusk: Map<string, Alignment>;
  revivalEffects: Map<string, ActiveEffect[]>;
}> {
  const { rows: live } = await tx.query<{ id: string; player_id: string; current_alignment: Alignment | null }>(
    'select id, player_id, current_alignment from seats where game_id = $1', [gameId]);
  const seatOfPlayer = new Map(live.map(s => [s.player_id, s.id]));
  const seatOf = (playerId: string | null) => (playerId ? (seatOfPlayer.get(playerId) ?? null) : null);
  const ofAction = new Map<string, Resolution>();
  const revivalEffects = new Map<string, ActiveEffect[]>();
  for (const a of actions) {
    if (a.outcome !== null) ofAction.set(a.id, resolution(a.outcome, { abilityWorked: a.abilityWorked ?? true, blockedBy: a.blockedBy ?? undefined }));
  }
  // A kill the code before steps wrote has no step either: it stands at the same point of the night.
  const byHand = resolution('recorded');
  const resultOf = (stepActionId: string | null) => (stepActionId === null ? byHand : ofAction.get(stepActionId));

  const deadAtDusk = new Set(snapshot.filter(s => !s.aliveAtDusk).map(s => s.playerId));
  const { rows: deaths } = await tx.query<{
    player_id: string; cause: DeathCause; caused_by_player_id: string | null; source_character_id: string | null; step_action_id: string | null; revived: boolean;
  }>(
    `select player_id, cause::text as cause, caused_by_player_id, source_character_id, step_action_id,
            exists (select 1 from revivals r where r.game_id = d.game_id and r.phase = d.phase and r.player_id = d.player_id
                    and r.source_character_id is not null) as revived
     from deaths d where game_id = $1 and phase = $2 and ${DEATH_STANDS_SQL} order by created_at, id`, [gameId, phase]);
  for (const d of deaths) {
    // Overridden to dead: they were dead from dusk, so this is no death of tonight.
    if (d.step_action_id === null && deadAtDusk.has(d.player_id) && !d.revived) continue;
    resultOf(d.step_action_id)?.deaths.push({
      seatId: seatOf(d.player_id)!, cause: d.cause, sourceCharacterId: d.source_character_id ?? '', sourceSeatId: seatOf(d.caused_by_player_id),
    });
  }

  const alignmentAtDusk = new Map(live.flatMap(s => (s.current_alignment ? [[s.id, s.current_alignment] as const] : [])));
  const { rows: changes } = await tx.query<{
    player_id: string; from_character_id: string; from_alignment: Alignment | null; to_character_id: string; to_alignment: Alignment;
    cause: Resolution['roleChangeCause']; step_action_id: string | null;
  }>(
    `select player_id, from_character_id, from_alignment, to_character_id, to_alignment, cause::text as cause, step_action_id
     from role_changes where game_id = $1 and phase = $2 order by recorded_at nulls first, id`, [gameId, phase]);
  // In night order, so the first change of a player says the side they were on at dusk (`settleRole` keeps it so).
  const actingOf = (stepActionId: string | null) => actions.find(a => a.id === stepActionId)?.actingAs ?? null;
  changes.sort((a, b) => stepOrder(phase, actingOf(a.step_action_id), scriptId) - stepOrder(phase, actingOf(b.step_action_id), scriptId));
  const read = new Set<string>();
  for (const c of changes) {
    const seatId = seatOf(c.player_id)!;
    if (!read.has(seatId) && c.from_alignment && c.from_character_id === snapshot.find(s => s.seatId === seatId)?.characterId) {
      alignmentAtDusk.set(seatId, c.from_alignment);
    }
    read.add(seatId);
    const result = resultOf(c.step_action_id);
    if (!result) continue;
    const alignmentOnly = c.from_character_id === c.to_character_id;
    result.roleChanges.push({ seatId, toCharacterId: c.to_character_id, toAlignment: c.to_alignment, ...(alignmentOnly ? { alignmentOnly } : {}) });
    result.roleChangeCause = c.cause;
  }

  // Confirmed steps write the rest (dawn adds its own effect rows, after which the night is over),
  // apart from what a death marked by hand leaves when it only seems to happen.
  if (ofAction.size > 0 || byHand.deaths.length > 0) {
    const { rows: effects } = await tx.query<{
      player_id: string; effect: EffectKind; ends_phase: string | null; source_player_id: string | null; source_character_id: string | null; step_action_id: string | null;
    }>(
      `select player_id, effect::text as effect, ends_phase, source_player_id, source_character_id, step_action_id
       from status_effects where game_id = $1 and phase = $2 and (step_action_id is not null or effect in ('appears_dead', 'used'))`, [gameId, phase]);
    for (const e of effects) {
      const effect = {
        seatId: seatOf(e.player_id)!, effect: e.effect, sourceSeatId: seatOf(e.source_player_id), sourceCharacterId: e.source_character_id,
        endsPhase: e.ends_phase, ...sourceNeeds(e.source_character_id, e.effect),
      };
      // This mark came from the revived player's own reading, outside the result the Storyteller confirmed.
      if (e.effect === 'grandchild' && e.step_action_id !== null) {
        const linked = revivalEffects.get(e.step_action_id) ?? [];
        linked.push(effect);
        revivalEffects.set(e.step_action_id, linked);
      } else {
        resultOf(e.step_action_id)?.effects.push(effect);
      }
    }
  }
  if (ofAction.size > 0) {
    const { rows: revivals } = await tx.query<{ player_id: string; step_action_id: string }>(
      'select player_id, step_action_id from revivals where game_id = $1 and phase = $2 and step_action_id is not null', [gameId, phase]);
    for (const v of revivals) ofAction.get(v.step_action_id)?.revivals.push({ seatId: seatOf(v.player_id)! });
    for (const i of await stepInfoFor(tx, gameId, phase)) ofAction.get(i.stepActionId)?.infoFor.push({ seatId: i.seatId, draft: i.draft });
  }
  return { ofAction, byHand: byHand.deaths.length || byHand.roleChanges.length ? byHand : null, alignmentAtDusk, revivalEffects };
}

/** The columns of an info row that say what it shows. */
export interface ShownRow {
  info_type: string; p1: string | null; p2: string | null; shown_character_id: string | null; shown_number: number | null;
  /** The whole lists (`seat_ids`, `character_ids`), as `SHOWN_LISTS_SQL` selects them; null when the row has none. */
  seat_ids: string[] | null; character_ids: string[] | null;
}

/** The columns of an `info_given` row `i` that hold its whole lists, with the players as seat ids in order. Add to a select that has `i`. */
export const SHOWN_LISTS_SQL = `
  (select array_agg(s.id order by u.ord) from unnest(i.shown_player_ids) with ordinality as u(pid, ord)
     join seats s on s.game_id = i.game_id and s.player_id = u.pid) as seat_ids,
  i.shown_character_ids as character_ids`;

/** A player's own answer, including starting information linked to their revival for undo. The info row is aliased as i. */
export const OWN_NIGHT_INFO_SQL = `(i.step_action_id is null or exists (
  select 1 from revivals r where r.game_id = i.game_id and r.phase = i.phase
    and r.player_id = i.player_id and r.step_action_id = i.step_action_id
))`;

/** The answer an info row holds (`shownIn` in nightInfo.ts the other way round). */
export function draftOf(r: ShownRow): InfoDraft {
  if (r.info_type === 'two_players_one_character') return { type: r.info_type, playerSeatIds: [r.p1 ?? '', r.p2 ?? ''], characterId: r.shown_character_id ?? '' };
  if (r.info_type === 'number') return { type: 'number', number: r.shown_number ?? 0 };
  if (r.info_type === 'character') return { type: 'character', characterId: r.shown_character_id ?? '', ...(r.p1 ? { playerSeatId: r.p1 } : {}) };
  if (r.info_type === 'characters') return { type: 'characters', characterIds: r.character_ids ?? [] };
  if (r.info_type === 'players') {
    return { type: 'players', playerSeatIds: r.seat_ids ?? [], ...(r.shown_character_id ? { characterId: r.shown_character_id } : {}) };
  }
  // A fake Demon info (the Lunatic's) has both lists; the real one has neither.
  if (r.info_type === 'demon_info' && r.seat_ids && r.character_ids) return { type: 'demon_info', minionSeatIds: r.seat_ids, bluffIds: r.character_ids };
  if (r.info_type === 'grimoire' && r.seat_ids && r.character_ids) return { type: 'grimoire', playerSeatIds: r.seat_ids, characterIds: r.character_ids };
  return { type: r.info_type as 'minion_info' | 'demon_info' | 'grimoire' };
}

/** Info that confirmed steps send other players tonight, with the step each came from. */
async function stepInfoFor(tx: Db, gameId: string, phase: string): Promise<{ stepActionId: string; seatId: string; draft: InfoDraft }[]> {
  const { rows } = await tx.query<ShownRow & { step_action_id: string; seat_id: string }>(
    `select i.step_action_id, s.id as seat_id, i.info_type::text as info_type, s1.id as p1, s2.id as p2, i.shown_character_id, i.shown_number,
            ${SHOWN_LISTS_SQL}
     from info_given i
     join seats s on s.game_id = i.game_id and s.player_id = i.player_id
     left join seats s1 on s1.game_id = i.game_id and s1.player_id = i.shown_player_1_id
     left join seats s2 on s2.game_id = i.game_id and s2.player_id = i.shown_player_2_id
     where i.game_id = $1 and i.phase = $2 and i.info_type <> 'role_reminder' and not ${OWN_NIGHT_INFO_SQL}
     order by i.sent_at`,
    [gameId, phase]);
  return rows.map(r => ({ stepActionId: r.step_action_id, seatId: r.seat_id, draft: draftOf(r) }));
}
