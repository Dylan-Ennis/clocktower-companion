/**
 * A confirmed night step: the result the Storyteller confirms for one night action (today, the
 * Demon's kill). Every row it writes (deaths, effects, role changes, revivals) carries the
 * night_actions row as `step_action_id` and the character whose ability caused it as
 * `source_character_id`, so undoing the step removes exactly its own rows and nothing the
 * Storyteller did by hand.
 */
import type { Resolution } from '@/lib/characters/abilities/types';
import type { Db } from '@/server/db';
import { AppError } from '@/server/errors';
import { resolvesStep } from '@/server/night';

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
    'select player_id, character_id_used from night_actions where id = $1 and game_id = $2 and phase = $3', [stepActionId, gameId, phase]);
  return a ?? null;
}

/** The SQL that picks a step's rows in a table, with the old-code rule for a kill step. `$1` game, `$2` phase, `$3` step. */
function stepRowsWhere(oldRule: string | null): string {
  const own = 'step_action_id = $3';
  return `game_id = $1 and phase = $2 and (${oldRule ? `${own} or (${oldRule})` : own})`;
}

/** Whether the step's rows include rows the code before steps wrote (only a kill step has them). */
function hasOldRows(action: { character_id_used: string } | null): boolean {
  return !!action && resolvesStep(action.character_id_used);
}

/** Writes a step's result: its outcome, deaths, role changes, effects and revivals, and updates the seats. */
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

  await tx.query('update night_actions set outcome = $2, ability_worked = $3 where id = $1',
    [stepActionId, r.outcome, r.abilityWorked]);
  for (const d of r.deaths) {
    await tx.query(
      `insert into deaths (game_id, phase, player_id, cause, caused_by_player_id, source_character_id, step_action_id)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [gameId, phase, playerOf(d.seatId), d.cause, d.sourceSeatId ? playerOf(d.sourceSeatId) : null, d.sourceCharacterId, stepActionId]);
    await tx.query(
      'update seats set is_alive = false, died_in_phase = $2, death_cause = $3 where id = $1', [d.seatId, phase, d.cause]);
  }
  const cause = r.roleChangeCause;
  for (const c of r.roleChanges) {
    const { rows: [from] } = await tx.query<{ current_character_id: string; current_alignment: string }>(
      'select current_character_id, current_alignment from seats where id = $1 and game_id = $2', [c.seatId, gameId]);
    if (!from) throw new AppError('NOT_FOUND', 'Seat not found');
    await tx.query(
      `insert into role_changes (game_id, phase, player_id, from_character_id, to_character_id, from_alignment, to_alignment, cause,
                                 source_character_id, step_action_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [gameId, phase, playerOf(c.seatId), from.current_character_id, c.toCharacterId, from.current_alignment, c.toAlignment, cause,
        source, stepActionId]);
    await tx.query('update seats set current_character_id = $2, current_alignment = $3 where id = $1', [c.seatId, c.toCharacterId, c.toAlignment]);
  }
  for (const e of r.effects) {
    await tx.query(
      `insert into status_effects (game_id, phase, player_id, effect, source_player_id, source_character_id, step_action_id)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [gameId, phase, playerOf(e.seatId), e.effect, e.sourceSeatId ? playerOf(e.sourceSeatId) : null, e.sourceCharacterId ?? source, stepActionId]);
  }
  for (const v of r.revivals) {
    await tx.query(
      'insert into revivals (game_id, phase, player_id, source_character_id, step_action_id) values ($1, $2, $3, $4, $5)',
      [gameId, phase, playerOf(v.seatId), source, stepActionId]);
    await tx.query('update seats set is_alive = true, died_in_phase = null, death_cause = null where id = $1', [v.seatId]);
  }
}

/**
 * Takes back a confirmed step: removes exactly its rows, puts the seats back, and clears the
 * action's outcome. For a kill step it also takes the rows the code before steps wrote for
 * that kill (see OLD_KILL_DEATHS).
 */
export async function undoStep(tx: Db, gameId: string, phase: string, stepActionId: string): Promise<void> {
  const old = hasOldRows(await stepAction(tx, gameId, phase, stepActionId));
  const params = [gameId, phase, stepActionId];

  // The step's deaths go first, so a revived seat's latest death below is never one this step wrote.
  const { rows: deaths } = await tx.query<{ id: string; player_id: string }>(
    `select id, player_id from deaths where ${stepRowsWhere(old ? OLD_KILL_DEATHS : null)}`, params);
  for (const d of deaths) {
    await tx.query(
      'update seats set is_alive = true, died_in_phase = null, death_cause = null where game_id = $1 and player_id = $2',
      [gameId, d.player_id]);
    await tx.query('delete from deaths where id = $1', [d.id]);
  }
  const diedInStep = new Set(deaths.map(d => d.player_id));

  const { rows: revived } = await tx.query<{ id: string; player_id: string }>(
    `select id, player_id from revivals where ${stepRowsWhere(null)}`, params);
  for (const v of revived) {
    await tx.query('delete from revivals where id = $1', [v.id]);
    // Dead again, as their latest death says.
    const { rows: [death] } = await tx.query<{ phase: string; cause: string }>(
      `select phase, cause::text as cause from deaths where game_id = $1 and player_id = $2
       order by substring(phase from 2)::int desc, (phase like 'D%') desc limit 1`, [gameId, v.player_id]);
    // Killed in this step and no death before it: they were alive before the step.
    if (!death && diedInStep.has(v.player_id)) continue;
    await tx.query(
      'update seats set is_alive = false, died_in_phase = $3, death_cause = $4 where game_id = $1 and player_id = $2',
      [gameId, v.player_id, death?.phase ?? null, death?.cause ?? null]);
  }

  await tx.query(`delete from status_effects where ${stepRowsWhere(null)}`, params);

  const { rows: changes } = await tx.query<{ id: string; player_id: string; from_character_id: string; from_alignment: string }>(
    `select id, player_id, from_character_id, from_alignment from role_changes where ${stepRowsWhere(old ? OLD_KILL_CHANGES : null)}`, params);
  for (const c of changes) {
    await tx.query(
      'update seats set current_character_id = $3, current_alignment = $4 where game_id = $1 and player_id = $2',
      [gameId, c.player_id, c.from_character_id, c.from_alignment]);
    await tx.query('delete from role_changes where id = $1', [c.id]);
  }

  await tx.query('update night_actions set outcome = null, ability_worked = null where id = $1', [stepActionId]);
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
