import type { Db } from '@/server/db';
import { getCharacter, type SpecialStepKind } from '@/lib/characters';
import { KILL_OUTCOMES, starpassCandidate, suggestKill, type KillOutcome, type KillSuggestion } from '@/lib/rules/kill';
import { checkInfo, infoKindFor, suggestInfo, type InfoDraft, type InfoKind, type RavenPreset } from '@/lib/rules/info';
import { buildNightChecklist } from '@/lib/rules/nightChecklist';
import { standingWhenActed } from '@/lib/rules/nightFacts';
import { triggeredPromptFor } from '@/lib/rules/prompts';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import {
  actsAfterDemon, becameDemonToday, executedToday, loadFacts, loadSnapshot, lockNightGame, nightNumber, poisonerGone, requireNight,
  type LoadedAction, type Rings, type SnapshotSeat,
} from '@/server/night';
import { loadInfoGrimoire, sentInfoFor, type SentInfo } from '@/server/nightInfo';
import { isUuid } from '@/server/sql';

export type TriggerState = 'not_triggered' | 'ready' | 'sent' | 'submitted';
export interface Submission { targetSeatIds: string[]; at: string }
export interface ConfirmedKill { outcome: KillOutcome; diedSeatId: string | null; newImpSeatId: string | null }

export interface NightRowCharacter {
  kind: 'character';
  seatId: string;
  characterId: string;
  actingAs: string;
  isDrunk: boolean;
  hints: string[];
  poisonedBy: 'poisoner' | 'storyteller' | null;
  poisonOverride: boolean | null;
  worked: boolean;
  /** False when this seat's dusk prompt was the decoy. */
  realPrompt: boolean;
  submission: Submission | null;
  kill: { suggestion: KillSuggestion | null; confirmed: ConfirmedKill | null; locked: boolean } | null;
  trigger: { state: TriggerState; submission: Submission | null } | null;
  /** Died during this night (the Demon's kill, or marked dead by hand). */
  diedTonight: boolean;
  /** Info the ST sends this seat tonight (not the Ravenkeeper: see raven). None for a player who died tonight. */
  info: InfoPanel | null;
  raven: RavenPanel | null;
}
export interface InfoPanel {
  kind: InfoKind; suggestion: InfoDraft | null; sent: SentInfo | null; registrationPossible: boolean;
  /** A word for the ST when the pre-fill can't be the truth. */
  note: string | null;
}
export interface RavenPanel {
  preset: RavenPreset | null;
  spySeatId: string | null;
  recluseSeatId: string | null;
  answer: { pickSeatId: string; shownCharacterId: string; truth: string } | null;
}
/** `sent` matters for Minion and Demon info only. */
export type NightRow = { kind: 'special'; step: SpecialStepKind; sent: boolean } | NightRowCharacter;

export interface NightView {
  phase: string;
  isNight: boolean;
  promptsOpen: boolean;
  canDusk: boolean;
  canDawn: boolean;
  /** Dusk prompts only (real and decoy alike). */
  progress: { submitted: number; total: number; waitingOnSeatIds: string[] };
  rows: NightRow[];
}

export { KILL_OUTCOMES, type KillOutcome, type KillSuggestion };

interface PromptState {
  seat_id: string; kind: 'dusk' | 'triggered'; record_as: string; submitted_at: string | null; closed_at: string | null; preset: RavenPreset | null;
}

const KILL_DEATHS = `('demon_kill', 'starpass_self_kill')`;

async function promptStates(db: Db, gameId: string, phase: string): Promise<PromptState[]> {
  const { rows } = await db.query<PromptState>(
    `select seat_id, kind, record_as, submitted_at::text as submitted_at, closed_at::text as closed_at, preset
     from night_prompts where game_id = $1 and phase = $2`,
    [gameId, phase],
  );
  return rows;
}

async function confirmedKill(db: Db, gameId: string, phase: string, imp: LoadedAction | undefined, snapshot: SnapshotSeat[]): Promise<ConfirmedKill | null> {
  if (!imp?.outcome) return null;
  const seatOf = new Map(snapshot.map(s => [s.playerId, s.seatId]));
  const { rows: deaths } = await db.query<{ player_id: string }>(
    `select player_id from deaths where game_id = $1 and phase = $2 and cause in ${KILL_DEATHS}`, [gameId, phase]);
  const { rows: changes } = await db.query<{ player_id: string }>(
    `select player_id from role_changes where game_id = $1 and phase = $2 and cause = 'starpass'`, [gameId, phase]);
  return {
    outcome: imp.outcome as KillOutcome,
    diedSeatId: deaths[0] ? (seatOf.get(deaths[0].player_id) ?? null) : null,
    newImpSeatId: changes[0] ? (seatOf.get(changes[0].player_id) ?? null) : null,
  };
}

/** The Storyteller's live night: the checklist in official order, built from the dusk snapshot. */
export async function nightView(db: Db, gameId: string): Promise<NightView> {
  const { rows: [game] } = await db.query<{ status: string; current_phase: string; script_id: string }>(
    'select status, current_phase, script_id from games where id = $1', [gameId]);
  const phase = game.current_phase;
  const empty = { submitted: 0, total: 0, waitingOnSeatIds: [] };
  if (!phase.startsWith('N')) {
    return { phase, isNight: false, promptsOpen: false, canDusk: true, canDawn: false, progress: empty, rows: [] };
  }
  const snapshot = await loadSnapshot(db, gameId, phase);
  if (snapshot.length === 0) {
    return { phase, isNight: true, promptsOpen: false, canDusk: true, canDawn: false, progress: empty, rows: [] };
  }

  const night = nightNumber(phase);
  const prompts = await promptStates(db, gameId, phase);
  const { facts, actions, overrides } = await loadFacts(db, gameId, phase, snapshot);
  const gone = await poisonerGone(db, gameId, facts.poisonerSeatId);
  const { rows: died } = await db.query<{ seat_id: string }>(
    `select s.id as seat_id from deaths d join seats s on s.game_id = d.game_id and s.player_id = d.player_id
     where d.game_id = $1 and d.phase = $2`, [gameId, phase]);
  const diedTonight = new Set(died.map(d => d.seat_id));
  const locked = prompts.some(p => p.kind === 'triggered');
  const impAction = actions.find(a => a.actingAs === 'imp' && a.kind === 'dusk');
  const confirmed = await confirmedKill(db, gameId, phase, impAction, snapshot);

  const checklist = buildNightChecklist({
    scriptId: game.script_id,
    night,
    playerCount: snapshot.length,
    seats: snapshot.map(s => ({
      seatId: s.seatId, characterId: s.characterId, drunkShownCharacterId: s.drunkShownCharacterId, aliveAtDusk: s.aliveAtDusk,
    })),
    executedToday: await executedToday(db, gameId, night),
    becameDemonTodaySeatId: await becameDemonToday(db, gameId, night),
  });

  const asSubmission = (a: LoadedAction | undefined): Submission | null => (a ? { targetSeatIds: a.targetSeatIds, at: a.submittedAt } : null);
  const sentInfo = await sentInfoFor(db, gameId, phase);
  const allSent = [...sentInfo.values()].flat();
  const realSeat = (characterId: string) => snapshot.find(s => s.characterId === characterId)?.seatId ?? null;

  const contextFor = await loadInfoGrimoire(db, gameId, phase);
  const infoPanel = (seatId: string, kind: InfoKind): InfoPanel => {
    const ctx = contextFor(seatId);
    const suggestion = suggestInfo(kind, ctx);
    const mine = (sentInfo.get(seatId) ?? []).filter(i => (kind === 'spy' ? i.infoType === 'grimoire' : !['minion_info', 'demon_info'].includes(i.infoType)));
    return {
      kind,
      suggestion,
      sent: mine[mine.length - 1] ?? null,
      registrationPossible: suggestion ? checkInfo(kind, suggestion, ctx).involvesRegistration : false,
      note: kind === 'librarian' && ctx.seats.filter(s => getCharacter(s.characterId).team === 'outsider').every(s => s.seatId === seatId && s.characterId === 'drunk')
        && ctx.seats.some(s => s.seatId === seatId && s.characterId === 'drunk')
        ? 'The Drunk is the only Outsider: any answer gives them false info.'
        : null,
    };
  };

  const rows: NightRow[] = await Promise.all(checklist.map(async (step): Promise<NightRow> => {
    if (step.kind !== 'character') {
      return { kind: 'special', step: step.kind, sent: allSent.some(i => i.infoType === step.kind) };
    }
    const infoKind = infoKindFor(step.actingAs);
    const dusk = prompts.find(p => p.seat_id === step.seatId && p.kind === 'dusk');
    const realPrompt = dusk?.record_as === 'night_action';
    const own = actions.find(a => a.seatId === step.seatId && a.kind === 'dusk');
    const isImpRow = step.actingAs === 'imp' && night > 1 && realPrompt;
    let trigger: NightRowCharacter['trigger'] = null;
    if (getCharacter(step.actingAs).wake === 'triggered') {
      const tp = prompts.find(p => p.seat_id === step.seatId && p.kind === 'triggered');
      const state: TriggerState = tp ? (tp.submitted_at ? 'submitted' : 'sent') : diedTonight.has(step.seatId) ? 'ready' : 'not_triggered';
      trigger = { state, submission: asSubmission(actions.find(a => a.seatId === step.seatId && a.kind === 'triggered')) };
    }
    return {
      kind: 'character',
      seatId: step.seatId,
      characterId: step.characterId,
      actingAs: step.actingAs,
      isDrunk: step.isDrunk,
      hints: step.hints,
      ...standingWhenActed(facts, step, actsAfterDemon(step.actingAs), gone),
      poisonOverride: overrides[step.seatId] ?? null,
      realPrompt,
      submission: realPrompt ? asSubmission(own) : null,
      kill: isImpRow
        ? {
            suggestion: own ? suggestKill(step.seatId, own.targetSeatIds[0], snapshot, facts) : null,
            confirmed: own === impAction ? confirmed : null,
            locked,
          }
        : null,
      trigger,
      diedTonight: diedTonight.has(step.seatId),
      // The dead learn nothing: no box to fill in (dawn drops any answer saved before they died).
      info: infoKind && infoKind !== 'ravenkeeper' && !diedTonight.has(step.seatId) ? infoPanel(step.seatId, infoKind) : null,
      raven: infoKind === 'ravenkeeper'
        ? (() => {
            const answer = (sentInfo.get(step.seatId) ?? []).find(i => i.infoType === 'character');
            const d = answer?.draft;
            return {
              preset: dusk?.preset ?? null,
              spySeatId: realSeat('spy'),
              recluseSeatId: realSeat('recluse'),
              answer: answer && d?.type === 'character'
                ? { pickSeatId: d.playerSeatId ?? '', shownCharacterId: d.characterId, truth: answer.truth }
                : null,
            };
          })()
        : null,
    };
  }));

  const duskPrompts = snapshot.map(s => prompts.find(p => p.seat_id === s.seatId && p.kind === 'dusk'));
  return {
    phase,
    isNight: true,
    promptsOpen: true,
    canDusk: false,
    canDawn: true,
    progress: {
      submitted: duskPrompts.filter(p => p?.submitted_at).length,
      total: snapshot.length,
      waitingOnSeatIds: snapshot.filter((_, i) => !duskPrompts[i]?.submitted_at).map(s => s.seatId),
    },
    rows,
  };
}

function seatIn(snapshot: SnapshotSeat[], seatId: string): SnapshotSeat {
  const s = isUuid(seatId) ? snapshot.find(x => x.seatId === seatId) : undefined;
  if (!s) throw new AppError('NOT_FOUND', 'Seat not found');
  return s;
}

/** The ST's poisoned call for one seat tonight: true, false, or null to follow the Poisoner. */
export async function setPoisonOverride(db: Db, gameId: string, seatId: string, poisoned: boolean | null): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    seatIn(await loadSnapshot(tx, gameId, phase), seatId);
    await tx.query(
      `update night_prompts set st_poisoned = $4 where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'dusk'`,
      [gameId, phase, seatId, poisoned],
    );
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'poison_set', payload: { seatId, poisoned } });
    return { ring: [game.st_channel_key] };
  });
}

/** Lets a player choose again (a mis-tap, a phone that died). */
export async function reopenPrompt(db: Db, gameId: string, seatId: string, kind: 'dusk' | 'triggered'): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const seat = seatIn(await loadSnapshot(tx, gameId, phase), seatId);
    const { rows: [p] } = await tx.query<{ id: string; record_as: string; acting_character_id: string; submitted_at: string | null; closed_at: string | null }>(
      `select id, record_as, acting_character_id, submitted_at, closed_at from night_prompts
       where game_id = $1 and phase = $2 and seat_id = $3 and kind = $4`,
      [gameId, phase, seatId, kind],
    );
    if (!p || !p.submitted_at || p.closed_at) throw new AppError('INVALID_STATE', 'There is nothing to reopen');
    if (kind === 'triggered') {
      const { rows: shown } = await tx.query(
        `select 1 from info_given where game_id = $1 and phase = $2 and player_id = $3 and info_type = 'character' and released_at is not null`,
        [gameId, phase, seat.playerId]);
      if (shown.length) throw new AppError('INVALID_STATE', 'Their answer has already been shown');
      // Their answer waits for dawn; a new choice gets a new answer.
      await tx.query(
        `delete from info_given where game_id = $1 and phase = $2 and player_id = $3 and info_type = 'character' and released_at is null`,
        [gameId, phase, seat.playerId]);
    }
    if (p.record_as === 'night_action') {
      const { rows: [a] } = await tx.query<{ outcome: string | null }>(
        'select outcome from night_actions where game_id = $1 and phase = $2 and player_id = $3', [gameId, phase, seat.playerId]);
      if (a?.outcome) {
        // The Imp chooses again: the confirmed kill goes with the old choice.
        await requireKillUnlocked(tx, gameId, phase);
        await undoKill(tx, gameId, phase);
      }
      await tx.query('delete from night_actions where game_id = $1 and phase = $2 and player_id = $3 and character_id_used = $4',
        [gameId, phase, seat.playerId, p.acting_character_id]);
    } else {
      await tx.query('delete from suspicion_picks where game_id = $1 and phase = $2 and player_id = $3', [gameId, phase, seat.playerId]);
    }
    await tx.query('update night_prompts set submitted_at = null where id = $1', [p.id]);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'prompt_reopened', payload: { seatId, kind } });
    return { ring: [seat.channelKey, game.st_channel_key] };
  });
}

async function requireKillUnlocked(tx: Db, gameId: string, phase: string): Promise<void> {
  const { rows } = await tx.query(
    `select 1 from night_prompts where game_id = $1 and phase = $2 and kind = 'triggered' limit 1`, [gameId, phase]);
  if (rows.length) throw new AppError('KILL_LOCKED', 'The kill is locked: a triggered prompt has already been sent');
}

/** Removes tonight's confirmed kill: the death, any starpass, and the Imp action's outcome. */
async function undoKill(tx: Db, gameId: string, phase: string): Promise<void> {
  const { rows: oldDeaths } = await tx.query<{ id: string; player_id: string }>(
    `select id, player_id from deaths where game_id = $1 and phase = $2 and cause in ${KILL_DEATHS}`, [gameId, phase]);
  for (const d of oldDeaths) {
    await tx.query(
      'update seats set is_alive = true, died_in_phase = null, death_cause = null where game_id = $1 and player_id = $2',
      [gameId, d.player_id]);
    await tx.query('delete from deaths where id = $1', [d.id]);
  }
  const { rows: oldChanges } = await tx.query<{ id: string; player_id: string; from_character_id: string; from_alignment: string }>(
    `select id, player_id, from_character_id, from_alignment from role_changes where game_id = $1 and phase = $2 and cause = 'starpass'`,
    [gameId, phase]);
  for (const c of oldChanges) {
    await tx.query(
      'update seats set current_character_id = $3, current_alignment = $4 where game_id = $1 and player_id = $2',
      [gameId, c.player_id, c.from_character_id, c.from_alignment]);
    await tx.query('delete from role_changes where id = $1', [c.id]);
  }
  await tx.query(
    `update night_actions set outcome = null, ability_worked = null where game_id = $1 and phase = $2 and character_id_used = 'imp'`,
    [gameId, phase]);
}

/**
 * The ST confirms (or changes) the result of the Imp's kill. Any earlier confirmation from
 * tonight is undone first, so changing it never leaves a stray death or role change behind.
 */
export async function confirmKill(db: Db, gameId: string, input: ConfirmedKill): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    if (nightNumber(phase) < 2) throw new AppError('INVALID_STATE', 'The Imp does not kill on the first night');
    const snapshot = await loadSnapshot(tx, gameId, phase);
    const { actions } = await loadFacts(tx, gameId, phase, snapshot);
    const impAction = actions.find(a => a.actingAs === 'imp' && a.kind === 'dusk');
    if (!impAction) throw new AppError('INVALID_STATE', 'Wait for the Imp to choose');
    await requireKillUnlocked(tx, gameId, phase);

    const imp = seatIn(snapshot, impAction.seatId);
    const target = impAction.targetSeatIds[0];
    const { outcome, diedSeatId, newImpSeatId } = input;
    const bad = (msg: string): never => { throw new AppError('BAD_REQUEST', msg); };
    if (!KILL_OUTCOMES.includes(outcome)) bad('Unknown outcome');
    const starpass = outcome === 'kill_succeeded' && target === imp.seatId;
    if (outcome === 'kill_succeeded') {
      if (diedSeatId !== target) bad('The player who dies must be the one the Imp chose');
      if (!snapshot.find(s => s.seatId === target)?.aliveAtDusk) bad('That player was already dead at dusk');
    } else if (outcome === 'mayor_redirect') {
      const died = diedSeatId ? snapshot.find(s => s.seatId === diedSeatId) : undefined;
      if (!died || !died.aliveAtDusk || died.seatId === imp.seatId) bad('Choose who dies instead of the Mayor');
    } else if (diedSeatId !== null) {
      bad('Nobody dies with that outcome');
    }
    if (starpass) {
      if (newImpSeatId === null) {
        if (starpassCandidate(snapshot, imp.seatId) !== null) bad('Choose the Minion who becomes the Imp');
      } else {
        const m = snapshot.find(s => s.seatId === newImpSeatId);
        if (!m || !m.aliveAtDusk || m.seatId === imp.seatId || getCharacter(m.characterId).team !== 'minion') {
          bad('The new Imp must be a living Minion');
        }
      }
    } else if (newImpSeatId !== null) {
      bad('Only an Imp who chose themself passes the Demon on');
    }

    // Undo tonight's earlier confirmation first.
    await undoKill(tx, gameId, phase);

    // Someone the Storyteller marked dead by hand tonight ("Mark dead" on the grimoire) can't die
    // again here: that would leave two deaths for one player. (Checked after the undo above, so
    // changing an earlier confirmation of the same kill is still fine; a refusal undoes nothing.)
    if (diedSeatId) {
      const { rows: [now] } = await tx.query<{ is_alive: boolean }>('select is_alive from seats where id = $1 and game_id = $2', [diedSeatId, gameId]);
      if (now && !now.is_alive) bad('That player is already marked dead. Undo that death first, then confirm the kill.');
    }

    // Apply the new one.
    await tx.query(
      `update night_actions set outcome = $4, ability_worked = $5
       where game_id = $1 and phase = $2 and player_id = $3 and character_id_used = 'imp'`,
      [gameId, phase, imp.playerId, outcome, outcome !== 'poisoned_no_effect'],
    );
    if (diedSeatId) {
      const died = seatIn(snapshot, diedSeatId);
      const cause = starpass ? 'starpass_self_kill' : 'demon_kill';
      await tx.query(
        'insert into deaths (game_id, phase, player_id, cause, caused_by_player_id) values ($1, $2, $3, $4, $5)',
        [gameId, phase, died.playerId, cause, imp.playerId]);
      await tx.query(
        'update seats set is_alive = false, died_in_phase = $2, death_cause = $3 where id = $1',
        [died.seatId, phase, cause]);
    }
    if (starpass && newImpSeatId) {
      const { rows: [m] } = await tx.query<{ player_id: string; current_character_id: string; current_alignment: string }>(
        'select player_id, current_character_id, current_alignment from seats where id = $1', [newImpSeatId]);
      await tx.query(
        `insert into role_changes (game_id, phase, player_id, from_character_id, to_character_id, from_alignment, to_alignment, cause)
         values ($1, $2, $3, $4, 'imp', $5, 'evil', 'starpass')`,
        [gameId, phase, m.player_id, m.current_character_id, m.current_alignment]);
      await tx.query(`update seats set current_character_id = 'imp', current_alignment = 'evil' where id = $1`, [newImpSeatId]);
    }
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'kill_confirmed', payload: { outcome, diedSeatId, newImpSeatId } });
    return { ring: [game.st_channel_key] };
  });
}

/** Sends the silent second prompt to a seat whose trigger was met tonight (TB: a Ravenkeeper killed). */
export async function sendTrigger(db: Db, gameId: string, seatId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const seat = seatIn(await loadSnapshot(tx, gameId, phase), seatId);
    const acting = getCharacter(seat.actingAs);
    if (acting.wake !== 'triggered' || !seat.aliveAtDusk) throw new AppError('INVALID_STATE', 'This player has no triggered prompt');
    if (acting.trigger === 'died_tonight') {
      const { rows } = await tx.query(
        'select 1 from deaths where game_id = $1 and phase = $2 and player_id = $3 limit 1', [gameId, phase, seat.playerId]);
      if (!rows.length) throw new AppError('INVALID_STATE', 'Not triggered tonight');
    }
    const { rows: sent } = await tx.query(
      `select 1 from night_prompts where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'triggered'`, [gameId, phase, seatId]);
    if (sent.length) throw new AppError('INVALID_STATE', 'Already sent');
    const prompt = triggeredPromptFor(acting.id);
    await tx.query(
      `insert into night_prompts (game_id, phase, seat_id, kind, character_id, acting_character_id, alive_at_dusk,
                                  title, header, choose_count, allow_self, record_as)
       values ($1, $2, $3, 'triggered', $4, $5, true, $6, $7, $8, $9, $10)`,
      [gameId, phase, seatId, seat.characterId, acting.id, prompt.title, prompt.header, prompt.count, prompt.allowSelf, prompt.recordAs],
    );
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'trigger_sent', payload: { seatId } });
    return { ring: [seat.channelKey, game.st_channel_key] };
  });
}
