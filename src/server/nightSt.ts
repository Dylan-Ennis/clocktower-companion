import type { Db } from '@/server/db';
import { getCharacter, getScript, type SpecialStepKind } from '@/lib/characters';
import { KILL_OUTCOMES, killSuggestion, suggestKill, type KillOutcome, type KillSuggestion } from '@/lib/rules/kill';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { isImpaired } from '@/lib/characters/abilities/health';
import { resolution } from '@/lib/characters/abilities/resolution';
import { buildNightState, conditionsBySeat, conditionsOf, drunkAt, judgedAt, standingAt } from '@/lib/characters/abilities/state';
import type { Condition, DayRecord, Resolution, StepChoice, StepResult } from '@/lib/characters/abilities/types';
import { checkInfo, infoGivenOnNight, infoKindFor, infoNote, startInfoKindFor, renderInfo, suggestInfo, type InfoContext, type InfoDraft, type InfoKind, type RavenPreset } from '@/lib/rules/info';
import { canRegister } from '@/lib/rules/infoHelpers';
import { triggeredPromptFor } from '@/lib/rules/prompts';
import { daySeats, extraDayOn } from '@/server/day';
import { appearsDeadSql, DEATH_STANDS_SQL } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import {
  actionPhaseColumn, duskWasSent, impKillPlan, loadNight, loadSnapshot, lockNightGame, nightNumber, requireNight, usesKillBox, wakesOnDeath,
  type LoadedAction, type LoadedNight, type NightGame, type PromptKind, type Rings, type SnapshotSeat,
} from '@/server/nightLoad';
import { releaseWaiting, syncRevivedPrompts, writePrompt } from '@/server/nightPrompts';
import { answersOnTrigger, dropOwnNightInfo, hasInfoTurn, loadInfoGrimoire, sentInfoFor, startingInfoRevival, untoldChoices, type SentInfo } from '@/server/nightInfo';
import { isRead, READ_KEYS, reviewKey, saveRead, type Review } from '@/server/nightReview';
import { isUuid } from '@/server/sql';
import { applyResolution, genericStep, pendingImmediateChoice, requireKillUnlocked, resolvesImmediately, stepResults, toStepResult, undoStep } from '@/server/steps';

export type TriggerState = 'not_triggered' | 'ready' | 'sent' | 'submitted';
export interface Submission {
  /** Empty when they chose nobody. */
  targetSeatIds: string[];
  at: string;
  /** The character they named, if they named one. */
  characterId?: string;
}
export interface ConfirmedKill {
  outcome: KillOutcome;
  diedSeatId: string | null;
  newImpSeatId: string | null;
  /** The alternate target when a redirect ended without a death. */
  redirectSeatId?: string;
}

export interface NightRowCharacter {
  kind: 'character';
  seatId: string;
  characterId: string;
  actingAs: string;
  repeat?: boolean;
  afterSwap?: boolean;
  gainedAbility?: string;
  demonDeathReading?: true;
  isDrunk: boolean;
  /** This player's ability was affected by drunkenness when it was their turn. */
  drunkAtTurn?: true;
  hints: string[];
  /** The character whose ability poisoned this seat, 'storyteller' for the ST's own call, or null. */
  poisonedBy: string | null;
  poisonOverride: boolean | null;
  worked: boolean;
  /** False when this seat's dusk prompt was the decoy. */
  realPrompt: boolean;
  submission: Submission | null;
  kill: { suggestion: KillSuggestion | null; confirmed: ConfirmedKill | null; locked: boolean; starpassSeatIds?: string[]; outOfDate?: boolean; saveAtDawn?: ConfirmedKill } | null;
  /**
   * The step the Storyteller confirms. Null for a character without one, when a step the
   * Storyteller runs alone has nothing to say, and while the player is still choosing, unless their
   * ability does something whatever they choose (the Pukka's kill of last night's player).
   */
  step: {
    /** Today's suggestion, and what the Storyteller may change in it. */
    prefill: StepResult; choices: StepChoice[];
    automatic?: boolean;
    /** A role change has already been shown to the affected player. */
    locked?: true;
    confirmed: StepResult | null;
    /** Confirmed, but the suggestion has changed since: the Storyteller must confirm again before dawn. */
    outOfDate: boolean;
    /** Who the suggestion leaves alive though they were to die, and why. */
    survivors: NonNullable<Resolution['survivors']>;
    revivalPreviews?: Record<string, { result: StepResult; survivors: NonNullable<Resolution['survivors']> }>;
  } | null;
  trigger: { state: TriggerState; submission: Submission | null } | null;
  /** Really died during this night (the Demon's kill, or marked dead by hand), not only for the table. */
  diedTonight: boolean;
  /** Info the ST sends this seat tonight (not the Ravenkeeper: see raven). None for a player who died tonight. */
  info: InfoPanel | null;
  raven: RavenPanel | null;
  /** The Demon who, as things stand, learns at dawn whom this player chose (the Lunatic): it has not read it in its question. */
  toldAtDawn: string[];
  /** Poison, drunkenness or a Vortox, as they stand at this player's turn. */
  affected?: Condition[];
  /** What their turn does, in plain sentences. A player is written `{seatId}`. */
  happens?: string[];
  /** What the Storyteller must read before dawn: a choice, or info that something affects. Absent when there is nothing to read. */
  review?: Review;
}
export interface InfoPanel {
  kind: InfoKind; suggestion: InfoDraft | null; sent: SentInfo | null; registrationPossible: boolean;
  /** A word for the ST when the pre-fill can't be the truth. */
  note: string | null;
  /** The true answer as the player would read it. */
  trueText?: string;
  /** Players who may register differently (Spy, Recluse) where it matters here. `reading`: the answer counting them that way, when the app can tell. */
  registers?: { seatId: string; characterId: string; asEvil: boolean; reading?: string }[];
  /** The saved answer was true, and no longer is. It is never changed for the Storyteller. */
  outdated?: true;
}
export interface RavenPanel {
  preset: RavenPreset | null;
  /** The first seat whose character may register as good. */
  registersGoodSeatId: string | null;
  /** The first seat whose character may register as evil. */
  registersEvilSeatId: string | null;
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
  /** Current grimoire state, including players with no turn on the checklist. */
  impairedSeatIds: string[];
  /** What affects each player: poisoned, drunk, or a Vortox's false info. */
  conditions?: Record<string, Condition[]>;
  /** Dusk prompts only (real and decoy alike). */
  progress: { submitted: number; total: number; waitingOnSeatIds: string[] };
  /**
   * Prompts still hidden because they wait for another player's choice (the Demon's, for the
   * Lunatic). Dawn waits until they are released.
   */
  held: { seatId: string; waitsForSeatId: string }[];
  rows: NightRow[];
}

export { KILL_OUTCOMES, type KillOutcome, type KillSuggestion };

interface PromptState {
  seat_id: string; kind: PromptKind; record_as: string; submitted_at: string | null; closed_at: string | null; preset: RavenPreset | null;
  waits_for_seat_id: string | null; released_at: string | null;
}

async function promptStates(db: Db, gameId: string, phase: string): Promise<PromptState[]> {
  const { rows } = await db.query<PromptState>(
    `select np.seat_id, np.kind, np.record_as, np.submitted_at::text as submitted_at, np.closed_at::text as closed_at, np.preset,
            np.waits_for_seat_id, np.released_at::text as released_at
     from night_prompts np join seats s on s.id = np.seat_id
     where np.game_id = $1 and np.phase = $2 and s.traveller_departed_at is null`,
    [gameId, phase],
  );
  return rows;
}

async function confirmedKill(db: Db, gameId: string, phase: string, kill: LoadedAction | undefined, snapshot: SnapshotSeat[]): Promise<ConfirmedKill | null> {
  if (!kill?.outcome) return null;
  const seatOf = new Map(snapshot.map(s => [s.playerId, s.seatId]));
  const { diedPlayerIds: [died], changedPlayerIds: [changed] } = await stepResults(db, gameId, phase, kill.id);
  const redirect = !died ? kill.redirectSeatId : null;
  return {
    outcome: kill.outcome as KillOutcome,
    diedSeatId: died ? (seatOf.get(died) ?? null) : null,
    newImpSeatId: changed ? (seatOf.get(changed) ?? null) : null,
    ...(redirect ? { redirectSeatId: redirect } : {}),
  };
}

/** The kill belongs to the actual Imp, including one who just became the Demon. */
function killActionOf(night: LoadedNight): LoadedAction | undefined {
  const killer = night.checklist.find(s => s.kind === 'character' && !s.repeat && s.characterId === s.actingAs && usesKillBox(s.actingAs));
  if (killer?.kind !== 'character') return undefined;
  return night.actions.find(a => a.seatId === killer.seatId && a.actingAs === killer.actingAs && a.kind !== 'repeat');
}

/** The Storyteller's live night: the checklist in official order, built from the dusk snapshot. */
export async function nightView(db: Db, gameId: string): Promise<NightView> {
  const { rows: [game] } = await db.query<{ current_phase: string; script_id: string; read: string[] }>(
    `select current_phase, script_id, ${READ_KEYS} as read from games g where id = $1`, [gameId]);
  const phase = game.current_phase;
  const empty = { submitted: 0, total: 0, waitingOnSeatIds: [] };
  if (!phase.startsWith('N')) {
    const extraDay = await extraDayOn(db, gameId, phase, game.script_id);
    return { phase, isNight: false, promptsOpen: false, canDusk: extraDay?.endsOnPhase !== phase, canDawn: false, progress: empty, held: [], rows: [], impairedSeatIds: [] };
  }
  const snapshot = await loadSnapshot(db, gameId, phase);
  if (snapshot.length === 0 && !await duskWasSent(db, gameId, phase)) {
    // Before Dusk only the Storyteller's own overrides can have put anything on a player.
    const seats = await daySeats(db, gameId, nightNumber(phase));
    const conditions = conditionsBySeat({ seats, effects: seats[0]?.effects ?? [] });
    return { phase, isNight: true, promptsOpen: false, canDusk: true, canDawn: false, progress: empty, held: [], rows: [], impairedSeatIds: [], conditions };
  }

  const night = nightNumber(phase);
  const prompts = await promptStates(db, gameId, phase);
  const tonight = await loadNight(db, gameId, phase, snapshot);
  const { facts, actions, overrides } = tonight;
  const { rows: died } = await db.query<{ seat_id: string; is_alive: boolean; cause: string; by_player_id: string | null }>(
    `select s.id as seat_id, s.is_alive, d.cause, d.caused_by_player_id as by_player_id from deaths d join seats s on s.game_id = d.game_id and s.player_id = d.player_id
     where d.game_id = $1 and d.phase = $2 and not ${appearsDeadSql('s')} and ${DEATH_STANDS_SQL}`, [gameId, phase]);
  const diedTonight = new Set(died.map(d => d.seat_id));
  const killedByDemon = new Set(died.filter(d => d.cause === 'demon_kill' && !d.is_alive).map(d => d.seat_id));
  const stillDead = new Set(died.filter(d => !d.is_alive).map(d => d.seat_id));
  const locked = prompts.some(p => p.kind === 'triggered');
  const impAction = killActionOf(tonight);
  const confirmed = await confirmedKill(db, gameId, phase, impAction, snapshot);
  const plan = impAction && impKillPlan(tonight, snapshot, impAction);
  const correction = plan?.ravenkeeperCorrection;
  const saveAtDawn = correction && prompts.some(p => p.kind === 'triggered' && p.seat_id === correction.raven.seatId)
    ? correction.kill : undefined;

  const asSubmission = (a: LoadedAction | undefined): Submission | null => (a
    ? { targetSeatIds: a.targetSeatIds, at: a.submittedAt, ...(a.targetCharacterId ? { characterId: a.targetCharacterId } : {}) } : null);
  const sentInfo = await sentInfoFor(db, gameId, phase);
  /** Minion and Demon team info is the team's own: the Lunatic's fake Demon info is the same kind of row, but theirs. */
  const onTeam = (seatId: string) => {
    const seat = snapshot.find(s => s.seatId === seatId);
    return !!seat && ['minion', 'demon'].includes(getCharacter(seat.characterId).team);
  };
  const teamSent = [...sentInfo].filter(([seatId]) => onTeam(seatId)).flatMap(([, list]) => list);
  /** The first seat whose real character may register as the given side. */
  const registersAsSeat = (alignment: 'good' | 'evil') =>
    snapshot.find(s => moduleFor(s.characterId).registersAs?.alignment === alignment)?.seatId ?? null;

  const contextFor = await loadInfoGrimoire(db, gameId, phase, tonight);
  const infoPanel = (seatId: string, kind: InfoKind, revivalActionId: string | null, repeat?: boolean): InfoPanel => {
    const ctx = contextFor(seatId, repeat);
    const suggestion = suggestInfo(kind, ctx);
    const spoken = suggestion && !['grimoire', 'minion_info', 'demon_info'].includes(suggestion.type);
    const seesGrimoire = getCharacter(kind).actionType === 'see_grimoire';
    const mine = (sentInfo.get(seatId) ?? []).filter(i => (i.revivalActionId ?? null) === revivalActionId && !!i.repeat === !!repeat
      && (seesGrimoire ? i.infoType === 'grimoire' : !(onTeam(seatId) && ['minion_info', 'demon_info'].includes(i.infoType))));
    const sent = mine[mine.length - 1] ?? null;
    return {
      kind,
      suggestion,
      sent,
      ...(spoken ? { trueText: renderInfo(kind, suggestion, ctx), registers: registersIn(kind, suggestion, ctx) } : {}),
      ...(sent && !sent.released && !sent.counted && sent.truth === 'true' && checkInfo(kind, sent.draft, ctx).truth === 'false' ? { outdated: true as const } : {}),
      registrationPossible: suggestion ? checkInfo(kind, suggestion, ctx).involvesRegistration : false,
      note: infoNote(kind, ctx),
    };
  };

  /** What a character told at Start (the Lunatic's fake Demon info) was told: shown, with nothing left to send. */
  const toldPanel = (seatId: string, kind: InfoKind): InfoPanel => {
    const told = (sentInfo.get(seatId) ?? []).filter(i => i.released);
    return { kind, suggestion: null, sent: told[told.length - 1] ?? null, registrationPossible: false, note: null };
  };

  const untold = await untoldChoices(db, gameId, phase, tonight, snapshot);
  const read = new Set(game.read);
  const { storytellerRulings: toldByHand } = getScript(tonight.scriptId);
  const day = toldByHand && night > 1 ? await dayRecord(db, gameId, `D${night - 1}`) : null;
  const atDusk = buildNightState(tonight, 0).seats;
  const current = buildNightState(tonight, tonight.steps.length);
  const conditions = conditionsBySeat(current);
  const rows: NightRow[] = await Promise.all(tonight.checklist.map(async (step): Promise<NightRow> => {
    if (step.kind !== 'character') {
      return { kind: 'special', step: step.kind, sent: teamSent.some(i => i.infoType === step.kind) };
    }
    const infoKind = infoKindFor(step.actingAs);
    const revivalActionId = infoKind ? startingInfoRevival(tonight, step.seatId) : null;
    // What was told at Start belongs to who they really are (the Lunatic acts as a Demon).
    const startInfoKind = night === 1 ? startInfoKindFor(step.characterId) : null;
    const kind = step.afterSwap ? 'after_swap' : step.repeat ? 'repeat' : 'dusk';
    const dusk = prompts.find(p => p.seat_id === step.seatId && p.kind === kind);
    const realPrompt = dusk?.record_as === 'night_action';
    const own = actions.find(a => a.seatId === step.seatId && a.kind === kind);
    const index = tonight.steps.findIndex(s => s.seatId === step.seatId && s.actingAs === step.actingAs && !!s.repeat === !!step.repeat);
    const generic = genericStep(tonight, index);
    const isImpRow = !step.repeat && step.characterId === step.actingAs && usesKillBox(step.actingAs) && night > 1 && realPrompt;
    let trigger: NightRowCharacter['trigger'] = null;
    if (getCharacter(step.actingAs).wake === 'triggered') {
      const tp = prompts.find(p => p.seat_id === step.seatId && p.kind === 'triggered');
      const state: TriggerState = tp ? (tp.submitted_at ? 'submitted' : 'sent') : diedTonight.has(step.seatId) ? 'ready' : 'not_triggered';
      trigger = { state, submission: asSubmission(actions.find(a => a.seatId === step.seatId && a.kind === 'triggered')) };
    }
    const state = buildNightState(tonight, judgedAt(tonight.steps, index));
    const standing = standingAt(state, step.seatId);
    const gainedAbility = tonight.steps[index]?.gainedAbility;
    const row: NightRowCharacter = {
      kind: 'character',
      seatId: step.seatId,
      characterId: step.characterId,
      actingAs: step.actingAs,
      ...(step.repeat ? { repeat: true } : {}),
      ...(step.afterSwap ? { afterSwap: true } : {}),
      ...(gainedAbility ? { gainedAbility } : {}),
      ...(moduleFor(step.actingAs).demonDeathReading && killedByDemon.has(step.seatId) ? { demonDeathReading: true as const } : {}),
      isDrunk: step.isDrunk,
      ...(drunkAt(state, step.seatId) ? { drunkAtTurn: true as const } : {}),
      hints: step.hints,
      poisonedBy: standing.poisonedBy,
      worked: standing.worked && !generic?.turned,
      poisonOverride: overrides[step.seatId] ?? null,
      realPrompt,
      submission: realPrompt && dusk?.submitted_at ? asSubmission(own) : null,
      kill: isImpRow
        ? {
            suggestion: !own ? null : step.afterSwap
              ? killSuggestion(moduleFor(step.actingAs).resolve!(own, buildNightState(tonight, index)))
              : plan?.suggestion ?? suggestKill(step.seatId, own.targetSeatIds[0], snapshot, facts),
            ...(own && own === impAction && plan && { starpassSeatIds: plan.starpassSeatIds, outOfDate: plan.outOfDate }),
            ...(own === impAction && saveAtDawn && { saveAtDawn }),
            confirmed: own === impAction ? confirmed : null,
            locked,
          }
        : null,
      step: generic && {
        ...(resolvesImmediately(step.actingAs) ? { automatic: true } : {}),
        ...(moduleFor(step.actingAs).changesCharacter && generic.confirmed?.roleChanges.length ? { locked: true as const } : {}),
        prefill: generic.prefill, choices: generic.suggestion.choices, confirmed: generic.confirmed, outOfDate: generic.outOfDate,
        survivors: generic.suggestion.survivors ?? [],
        ...(generic.suggestion.revivalResults && {
          revivalPreviews: Object.fromEntries(Object.entries(generic.suggestion.revivalResults).map(([id, r]) => [id, {
            result: toStepResult(r), survivors: r.survivors ?? [],
          }])),
        }),
      },
      trigger,
      toldAtDawn: untold.filter(u => u.bySeatId === step.seatId).map(u => u.toSeatId),
      diedTonight: diedTonight.has(step.seatId),
      // The dead learn nothing: no box to fill in (dawn drops any answer saved before they died).
      // Nothing for a character with no info tonight (the Godfather after the first night).
      info: stillDead.has(step.seatId) && !seatIn(snapshot, step.seatId).regainedAbility ? null
        : startInfoKind ? toldPanel(step.seatId, startInfoKind)
          : infoKind && !answersOnTrigger(infoKind) && (infoGivenOnNight(infoKind, night) || revivalActionId !== null
            || seatIn(snapshot, step.seatId).gainedTonight || seatIn(snapshot, step.seatId).regainedAbility)
            && hasInfoTurn(tonight, seatIn(snapshot, step.seatId))
            ? infoPanel(step.seatId, infoKind, revivalActionId, step.repeat) : null,
      raven: answersOnTrigger(infoKind)
        ? (() => {
            const answer = (sentInfo.get(step.seatId) ?? []).find(i => i.infoType === 'character');
            const d = answer?.draft;
            return {
              preset: dusk?.preset ?? null,
              registersGoodSeatId: registersAsSeat('good'),
              registersEvilSeatId: registersAsSeat('evil'),
              answer: answer && d?.type === 'character'
                ? { pickSeatId: d.playerSeatId ?? '', shownCharacterId: d.characterId, truth: answer.truth }
                : null,
            };
          })()
        : null,
      affected: conditionsOf(state, step.seatId),
    };
    // Once a character change is saved, what is left to do about it is done.
    const me = state.seats.find(s => s.seatId === step.seatId);
    if (me && !(moduleFor(step.actingAs).changesCharacter && generic?.confirmed)) {
      const happens = moduleFor(step.actingAs).explain?.({
        // Someone marked dead by hand is dead at their turn too, whatever the order of the steps says.
        me: { ...me, alive: me.alive && !stillDead.has(step.seatId) },
        action: realPrompt && dusk?.submitted_at && own ? own : null,
        state, atDusk, conditions, day, worked: row.worked, killedByDemon: killedByDemon.has(step.seatId),
        mustLie: row.affected!.some(c => c.kind === 'false_info'),
        kills: (generic?.confirmed ?? generic?.prefill)?.deaths.map(d => d.seatId) ?? [],
      });
      if (happens?.length) row.happens = happens;
    }
    const playerId = snapshot.find(s => s.seatId === step.seatId)?.playerId;
    const killedByHand = died.some(d => d.cause === 'demon_kill' && d.by_player_id === playerId && own?.targetSeatIds.includes(d.seat_id));
    const review = reviewOf(row, { killedByHand, toldByHand: !!toldByHand, dead: stillDead.has(step.seatId), read });
    return review ? { ...row, review } : row;
  }));

  const impairedSeatIds = current.seats.filter(s => isImpaired(s.seatId, current.effects)).map(s => s.seatId);
  const duskPrompts = snapshot.map(s => prompts.find(p => p.seat_id === s.seatId && p.kind === 'after_swap' && !p.closed_at)
    ?? prompts.find(p => p.seat_id === s.seatId && p.kind === 'repeat' && !p.closed_at)
    ?? prompts.find(p => p.seat_id === s.seatId && p.kind === 'dusk'));
  const held = prompts.flatMap(p => (p.waits_for_seat_id && !p.released_at && !p.closed_at ? [{ seatId: p.seat_id, waitsForSeatId: p.waits_for_seat_id }] : []));
  return {
    phase,
    isNight: true,
    promptsOpen: true,
    canDusk: false,
    canDawn: held.length === 0 && !pendingImmediateChoice(tonight) && (!plan?.outOfDate || !!saveAtDawn),
    impairedSeatIds,
    conditions,
    progress: {
      submitted: duskPrompts.filter(p => p?.submitted_at || p?.closed_at).length,
      total: snapshot.length,
      waitingOnSeatIds: snapshot.filter((_, i) => !duskPrompts[i]?.submitted_at && !duskPrompts[i]?.closed_at).map(s => s.seatId),
    },
    held,
    rows,
  };
}

/** Who nominated and who voted yes on this day. A total typed in without names leaves `votesComplete` false. */
async function dayRecord(db: Db, gameId: string, phase: string): Promise<DayRecord> {
  const { rows } = await db.query<{ nominator: string; vote_count: number; named: number; voters: string[] | null }>(
    `select ns.id as nominator, n.vote_count, coalesce(sum(v.weight), 0)::int as named, array_remove(array_agg(vs.id), null) as voters
     from nominations n join seats ns on ns.game_id = n.game_id and ns.player_id = n.nominator_id
     left join votes v on v.nomination_id = n.id and v.voted_yes
     left join seats vs on vs.game_id = n.game_id and vs.player_id = v.voter_id
     where n.game_id = $1 and n.phase = $2
     group by n.id, ns.id`, [gameId, phase]);
  return {
    nominatorSeatIds: rows.map(r => r.nominator), yesVoterSeatIds: rows.flatMap(r => r.voters ?? []),
    votesComplete: rows.every(r => r.named === r.vote_count),
  };
}

/** The players who may register differently where it matters for this answer, one at a time. */
function registersIn(kind: InfoKind, suggestion: InfoDraft, ctx: InfoContext): NonNullable<InfoPanel['registers']> {
  const able = ctx.seats.filter(s => canRegister(ctx, s));
  return able.flatMap(seat => {
    const others = able.filter(s => s !== seat).map(s => s.seatId);
    if (!checkInfo(kind, suggestion, { ...ctx, poisonedSeatIds: [...ctx.poisonedSeatIds, ...others] }).involvesRegistration) return [];
    const alignment = moduleFor(seat.characterId).registersAs?.alignment;
    const who = { seatId: seat.seatId, characterId: seat.characterId, asEvil: alignment === 'evil' };
    const as = suggestInfo(kind, { ...ctx, seats: ctx.seats.map(s => (s === seat ? { ...s, alignment } : s)) });
    if (suggestion.type !== 'number' || as?.type !== 'number' || moduleFor(kind).needsRedHerring) return [who];
    // A count that comes out the same either way: they change nothing.
    return as.number === suggestion.number ? [] : [{ ...who, reading: renderInfo(kind, as, ctx) }];
  });
}

/** What this row asks the Storyteller to read before dawn, or null. Confirming what happens by hand counts as reading it. */
function reviewOf(row: NightRowCharacter, on: { killedByHand: boolean; toldByHand: boolean; dead: boolean; read: Set<string> }): Review | null {
  const { info, kill, step } = row;
  const affected = (row.affected?.length ?? 0) > 0;
  // On a script whose info the app does not send, only a Townsfolk who learns something tonight (not a living Sage).
  const learns = info ? !!(info.suggestion || info.sent) && !info.sent?.released
    : on.toldByHand && !on.dead && getCharacter(row.actingAs).team === 'townsfolk'
      && (!!row.happens?.length || getCharacter(row.actingAs).actionType === 'info_only');
  // Someone whose death does something (the Sage, the Barber) leaves the Storyteller with a job to do.
  const needed = row.realPrompt ? !!row.submission : (on.dead && !!row.happens?.length) || (learns && (affected || !!info?.registers?.length));
  const picking = !!step && !step.confirmed && step.choices.some(c => c.kind === 'pick_twin');
  if (!needed && !picking && !info?.outdated && !step?.outOfDate) return null;
  const key = reviewKey(row);
  const byHand = on.killedByHand || (!!kill?.confirmed && (!kill.outOfDate || !!kill.saveAtDawn))
    || (!!step?.confirmed && !step.automatic && !step.outOfDate);
  const mustConfirm = picking || !!step?.outOfDate || (!!kill?.outOfDate && !kill.saveAtDawn);
  return { key, done: !mustConfirm && (byHand || on.read.has(key)), ...(byHand && !mustConfirm ? { confirmed: true as const } : {}), ...(mustConfirm ? { mustConfirm: true as const } : {}) };
}

/** The Storyteller has read a row ("I understand"). The key is what their screen showed, so a tick never covers something newer. */
export async function understandRow(db: Db, gameId: string, input: { seatId: string; key: string }): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const row = (await nightView(tx, gameId)).rows.find(r => r.kind === 'character' && r.seatId === input.seatId && r.review?.key === input.key);
    if (row?.kind !== 'character') throw new AppError('INVALID_STATE', 'This changed just now. Read it again.');
    if (row.review!.mustConfirm) throw new AppError('INVALID_STATE', 'Confirm this step first.');
    if (!isRead(row)) await saveRead(tx, { gameId, phase, seatId: input.seatId, key: input.key });
    return { ring: [game.st_channel_key] };
  });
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
    const snapshot = await loadSnapshot(tx, gameId, phase);
    seatIn(snapshot, seatId);
    await tx.query(
      `update night_prompts set st_poisoned = $4 where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'dusk'`,
      [gameId, phase, seatId, poisoned],
    );
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'poison_set', payload: { seatId, poisoned } });
    const changed = await reconcileRavenkeeper(tx, game, phase, snapshot);
    return { ring: [game.st_channel_key, ...changed] };
  });
}

/** Lets a player choose again (a mis-tap, a phone that died). */
export async function reopenPrompt(db: Db, gameId: string, seatId: string, kind: PromptKind): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const snapshot = await loadSnapshot(tx, gameId, phase);
    const seat = seatIn(snapshot, seatId);
    const { rows: [p] } = await tx.query<{
      id: string; record_as: string; acting_character_id: string; submitted_at: string | null; closed_at: string | null; waits_for_seat_id: string | null;
    }>(
      `select id, record_as, acting_character_id, submitted_at, closed_at, waits_for_seat_id from night_prompts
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
        `delete from info_given where game_id = $1 and phase = $2 and player_id = $3 and info_type = 'character' and released_at is null
           and step_action_id is null`,
        [gameId, phase, seat.playerId]);
    }
    if (p.record_as === 'night_action') {
      if (kind === 'dusk' && infoKindFor(p.acting_character_id)) {
        await dropOwnNightInfo(tx, gameId, phase, seat, 'choice_reopened');
      }
      const phaseColumn = actionPhaseColumn(kind);
      const { rows: [a] } = await tx.query<{ id: string; outcome: string | null }>(
        `select id, outcome from night_actions where game_id = $1 and ${phaseColumn} = $2 and player_id = $3`,
        [gameId, phase, seat.playerId]);
      if (a?.outcome) {
        if (moduleFor(p.acting_character_id).changesCharacter) {
          throw new AppError('INVALID_STATE', 'That change has already been shown to the player.');
        }
        // The Imp chooses again: the confirmed kill goes with the old choice.
        await requireKillUnlocked(tx, gameId, phase);
        await undoStep(tx, gameId, phase, a.id);
      }
      await tx.query(`delete from night_actions where game_id = $1 and ${phaseColumn} = $2 and player_id = $3 and character_id_used = $4`,
        [gameId, phase, seat.playerId, p.acting_character_id]);
    } else {
      await tx.query('delete from suspicion_picks where game_id = $1 and phase = $2 and player_id = $3', [gameId, phase, seat.playerId]);
    }
    await tx.query('update night_prompts set submitted_at = null where id = $1', [p.id]);
    // The Demon's open question says whom the Lunatic chose: it follows when either chooses again.
    const refreshed = kind === 'dusk' || kind === 'after_swap'
      ? await releaseWaiting(tx, gameId, phase, p.waits_for_seat_id ? seatIn(snapshot, p.waits_for_seat_id) : seat, snapshot, 'st', false) : [];
    const revived = await syncRevivedPrompts(tx, gameId, phase);
    const changed = moduleFor(p.acting_character_id).autoEffect?.effect === 'poisoned' ? await reconcileRavenkeeper(tx, game, phase, snapshot) : [];
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'prompt_reopened', payload: { seatId, kind } });
    return { ring: [...new Set([seat.channelKey, game.st_channel_key, ...refreshed, ...revived, ...changed])] };
  });
}

/**
 * The ST stops waiting for a player who won't choose in time (the Lunatic). `seatId` is a player
 * whose prompt waits for them (the Demon); every prompt that waits for the same player is let
 * through with it.
 */
export async function releasePrompt(db: Db, gameId: string, seatId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const snapshot = await loadSnapshot(tx, gameId, phase);
    seatIn(snapshot, seatId);
    const waiting = (await promptStates(tx, gameId, phase)).find(p => p.seat_id === seatId && !p.closed_at && p.waits_for_seat_id !== null);
    if (!waiting) throw new AppError('INVALID_STATE', 'This prompt is not waiting for anyone');
    const released = await releaseWaiting(tx, gameId, phase, seatIn(snapshot, waiting.waits_for_seat_id!), snapshot, 'st');
    return { ring: released.length ? [...released, game.st_channel_key] : [] };
  });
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
    const night = await loadNight(tx, gameId, phase, snapshot);
    const impAction = killActionOf(night);
    if (!impAction) throw new AppError('INVALID_STATE', 'Wait for the Imp to choose');
    await requireKillUnlocked(tx, gameId, phase);

    const imp = seatIn(snapshot, impAction.seatId);
    const target = impAction.targetSeatIds[0];
    const plan = impKillPlan(night, snapshot, impAction, input.outcome === 'mayor_redirect' ? input.diedSeatId : null);
    const { newImpSeatId } = input;
    let { outcome, diedSeatId } = input;
    const bad = (msg: string): never => { throw new AppError('BAD_REQUEST', msg); };
    if (!KILL_OUTCOMES.includes(outcome)) bad('Unknown outcome');
    const starpass = outcome === 'kill_succeeded' && target === imp.seatId;
    if (outcome === 'kill_succeeded') {
      if (diedSeatId !== target) bad('The player who dies must be the one the Imp chose');
      if (!snapshot.find(s => s.seatId === target)?.aliveAtDusk) bad('That player was already dead at dusk');
      if (plan.suggestion.outcome !== 'kill_succeeded') bad('The Imp’s attack cannot kill that player. Check protection and poison.');
    } else if (outcome === 'mayor_redirect') {
      const died = diedSeatId ? snapshot.find(s => s.seatId === diedSeatId) : undefined;
      if (!died || died.seatId === imp.seatId || died.seatId === target) bad('Choose another player for the redirect');
      // A redirect moves the attack, not an automatic death. The new target's own protections still apply.
      const redirected = plan.redirected ?? bad('This attack cannot be redirected.');
      if (!redirected.diedSeatId) {
        outcome = redirected.outcome;
        diedSeatId = null;
      }
    } else if (diedSeatId !== null) {
      bad('Nobody dies with that outcome');
    }
    if (starpass) {
      if (newImpSeatId === null && plan.starpassSeatIds.length) bad('Choose the Minion who becomes the Imp');
      if (newImpSeatId !== null && !plan.starpassSeatIds.includes(newImpSeatId)) {
        bad('Choose an eligible living Minion. A working Scarlet Woman must take over with five or more players alive.');
      }
    } else if (newImpSeatId !== null) {
      bad('Only an Imp who chose themself passes the Demon on');
    }

    await saveImpKill(tx, gameId, phase, impAction, plan.key, {
      outcome, diedSeatId, newImpSeatId,
      ...(input.outcome === 'mayor_redirect' && !diedSeatId ? { redirectSeatId: input.diedSeatId! } : {}),
    }, 'st');
    return { ring: [game.st_channel_key] };
  });
}

/** Persist the result and the choices it depended on together, including a blocked Mayor redirect. */
async function saveImpKill(
  tx: Db, gameId: string, phase: string, action: LoadedAction, key: string, result: ConfirmedKill, actor: 'st' | 'system',
): Promise<void> {
  const { outcome, diedSeatId, newImpSeatId } = result;
  await undoStep(tx, gameId, phase, action.id);
  // Check after undoing the original kill so a separate death recorded by hand is never duplicated.
  if (diedSeatId) {
    const { rows: [now] } = await tx.query<{ is_alive: boolean }>('select is_alive from seats where id = $1 and game_id = $2', [diedSeatId, gameId]);
    if (now && !now.is_alive) throw new AppError('BAD_REQUEST', 'That player is already marked dead. Undo that death first, then confirm the kill.');
  }
  const starpass = diedSeatId === action.seatId;
  await applyResolution(tx, gameId, phase, action.id, resolution(outcome, {
    deaths: diedSeatId
      ? [{ seatId: diedSeatId, cause: starpass ? 'starpass_self_kill' : 'demon_kill', sourceCharacterId: action.actingAs, sourceSeatId: action.seatId }]
      : [],
    roleChanges: starpass && newImpSeatId ? [{ seatId: newImpSeatId, toCharacterId: action.actingAs, toAlignment: 'evil' }] : [],
    abilityWorked: outcome !== 'poisoned_no_effect',
    roleChangeCause: starpass ? 'starpass' : 'ability',
  }));
  await tx.query('update night_actions set prefill_key = $2 where id = $1', [action.id, key]);
  await logEvent(tx, { gameId, phase, actor, type: 'kill_confirmed', payload: result });
}

/** Withdraw a cancelled Ravenkeeper wake and its held answer in the same transaction as
 * the corrected attack, keeping their ordinary dusk pick intact. */
export async function reconcileRavenkeeper(
  tx: Db, game: NightGame, phase: string, snapshot: SnapshotSeat[], loaded?: LoadedNight,
): Promise<string[]> {
  if (game.script_id !== 'trouble-brewing' || !snapshot.some(s => wakesOnDeath(s.actingAs) && s.aliveAtDusk)) return [];
  const { rows: [prompt] } = await tx.query<{ id: string; seat_id: string }>(
    `select id, seat_id from night_prompts where game_id = $1 and phase = $2 and kind = 'triggered'
       and acting_character_id = 'ravenkeeper' and closed_at is null`, [game.id, phase]);
  if (!prompt) return [];
  const night = loaded ?? await loadNight(tx, game.id, phase, snapshot);
  const action = killActionOf(night);
  if (!action?.outcome) return [];
  const plan = impKillPlan(night, snapshot, action);
  const correction = plan.ravenkeeperCorrection;
  if (!correction || correction.raven.seatId !== prompt.seat_id) return [];
  const { raven, kill } = correction;

  await dropOwnNightInfo(tx, game.id, phase, raven, 'death_prevented');
  await tx.query("delete from night_actions where game_id = $1 and phase = $2 and player_id = $3 and character_id_used = 'ravenkeeper'",
    [game.id, phase, raven.playerId]);
  await tx.query('delete from night_prompts where id = $1', [prompt.id]);
  await saveImpKill(tx, game.id, phase, action, plan.key, kill, 'system');
  return [raven.channelKey];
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
    await writePrompt(tx, {
      gameId, phase, seatId, kind: 'triggered', characterId: seat.characterId, actingCharacterId: acting.id, aliveAtDusk: true, prompt,
    });
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'trigger_sent', payload: { seatId } });
    return { ring: [seat.channelKey, game.st_channel_key] };
  });
}
