import type { Db } from '@/server/db';
import { CUSTOM_SCRIPT_ID, charactersForScript, getCharacter, type Alignment } from '@/lib/characters';
import { deathOutcome, seemingDeath } from '@/lib/characters/abilities/deaths';
import { appearsDead, dayOf, phaseRank } from '@/lib/characters/abilities/effects';
import { executionResult } from '@/lib/characters/abilities/execution';
import { isHealthy, isImpaired } from '@/lib/characters/abilities/health';
import { moduleFor, moduleOrNull } from '@/lib/characters/abilities/registry';
import { buildNightState, conditionsBySeat, effectsInPlay } from '@/lib/characters/abilities/state';
import type { Condition, DeathCause, NightState } from '@/lib/characters/abilities/types';
import { demonSuccessor, masterVotesFor, onTheBlock, scriptExtendsGame, slayerShot, virginTrigger, voteThreshold, type DaySeat, type MasterVote } from '@/lib/rules/day';
import { twinSides } from '@/lib/rules/twins';
import { DEATH_STANDS_SQL, loadActiveEffects, publiclyAliveSql, writeEffect } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { cancelOpenExile, exilesOn, type ExileView } from '@/server/exileRows';
import { loadNight, loadSnapshot, lockNightGame, nightNumber, type NightGame, type Rings } from '@/server/nightLoad';
import { syncRevivedPrompts } from '@/server/nightPrompts';
import { isUuid } from '@/server/sql';
import { phoneVoteState, raisedHands, supportsHandSignals, type Ballot } from '@/server/phoneVoteState';
import { settleSeats } from '@/server/steps';
import { abilityGrants, activeTraveller, ballotEffects, mayCastBallot, type AbilityGrant } from '@/server/travellerAbilityState';
import { twinPairs } from '@/server/twinPairs';

/** A nomination of a player whose ability reacts to it (the Virgin): what should happen and what was recorded. */
export interface VirginView { triggers: boolean; registrationPossible: boolean; recorded: 'virgin_triggered' | 'no_effect' | null }

export interface NominationView {
  id: string;
  nominatorSeatId: string | null;
  nomineeSeatId: string;
  voteCount: number;
  threshold: number;
  aliveCount: number;
  onTheBlock: boolean;
  executed: boolean;
  executedSeatId?: string;
  additionalExecution?: boolean;
  judgment?: 'pass' | 'fail';
  tallied?: boolean;
  /** Who voted yes, at the full logging level; null at the light level. */
  yesSeatIds: string[] | null;
  liveVoteCount?: number;
  /** Public hands for a phone vote still in progress, separate from the actual yes votes. */
  raisedSeatIds?: string[];
  virgin: VirginView | null;
  /** Online games: where the phone vote on this nomination stands. Null in person. */
  phoneVote: 'not_started' | 'open' | 'closed' | null;
}

export const GOSSIP_RESULTS = ['gossip_true', 'gossip_false', 'gossip_unsure'] as const;
type GossipResult = (typeof GOSSIP_RESULTS)[number];

export interface DayView {
  phase: string;
  /** Who the table knows as alive: the count the vote threshold comes from. */
  aliveCount: number;
  threshold: number;
  loggingLevel: 'light' | 'full';
  playMode: 'in_person' | 'online';
  diedLastNightSeatIds: string[];
  nominations: NominationView[];
  /** Today's exiles of Travellers, an open one included. */
  exiles: ExileView[];
  deathsToday: { deathId: string; seatId: string; cause: string }[];
  executionDone: boolean;
  masterVotes?: MasterVote[];
  noExecutionWarning?: string;
  /** The Evil Twin's pair, while the Evil Twin lives. `sameSide`: they no longer oppose each other, so the Storyteller picks a new twin. */
  twins?: { evilSeatId: string; goodSeatId: string; /** Whose character makes the pair: usually the evil one. */ holderSeatId: string; sameSide: boolean };
  nightChoices?: { kind: 'curse' | 'claim'; seatId: string; targetSeatId: string; characterId?: string }[];
  execution: { needsChoice: 'survives' | null };
  executionScarletWomanSeatId: string | null;
  survivedExecutionSeatId: string | null;
  extraDay: { endsOnPhase: string } | null;
  gossipStatements: { seatId: string; result: GossipResult | null }[];
  moonchildPicks: { seatId: string; targetSeatId: string | null }[];
  /** Who is poisoned or drunk today. */
  impairedSeatIds: string[];
  /** What affects each player today: poisoned, drunk, or a Vortox's false info. */
  conditions?: Record<string, Condition[]>;
  slayerUsedSeatIds: string[];
  shotsToday: { abilityId: string; shooterSeatId: string; targetSeatId: string; hit: boolean }[];
  bishopNeedsNominee?: boolean;
  scapegoatSeatId?: string;
  butcherSeatId?: string;
  travellerVoters?: { eligible: string[]; namedVotesRequired: boolean };
  minimumVoteTotal?: number;
  /** For the Storyteller's preview when entering named votes. */
  voteWeights?: Record<string, number>;
}

/** `alive` is the truth, for the rules of the game. What players see and may do goes by `publiclyAlive`. */
export interface DaySeatRow extends DaySeat, AbilityGrant {
  travellerType: string | null;
  repeatAbility?: boolean;
  voteWeight?: number;
  beggarTokens?: number;
  /** The seat stays in vote history after the player leaves the circle. */
  departedAt: Date | string | null;
  /** Alive as far as the table knows: false too for a player who only looks dead (the Zombuul). */
  publiclyAlive: boolean;
  /** The side they are on now, which an ability can have changed (the Goon). */
  alignment: Alignment;
  playerId: string;
  channelKey: string;
  ghostVoteUsed: boolean;
  diedInPhase: string | null;
  /** The seat was still dead at dusk before its latest recorded night death. */
  deadAtDuskBeforeDeath: boolean;
}

/**
 * Every seat as it is right now, with the effects that hold on this day. Sources are read live,
 * so a dead Poisoner's poison is gone, and undoing that death brings it back.
 */
export async function daySeats(tx: Db, gameId: string, day: number): Promise<DaySeatRow[]> {
  const active = await loadActiveEffects(tx, gameId, dayOf(day));
  const { rows } = await tx.query<{
    id: string; seat_number: number; current_character_id: string; current_alignment: Alignment | null; is_alive: boolean; publicly_alive: boolean;
    player_id: string; channel_key: string; ghost_vote_used: boolean; died_in_phase: string | null; traveller_departed_at: Date | string | null;
    dead_at_dusk_before_death: boolean; traveller_type: string | null;
  }>(
    `select s.id, s.seat_number, s.current_character_id, s.current_alignment, s.is_alive, ${publiclyAliveSql('s')} as publicly_alive, s.player_id,
            s.channel_key, s.ghost_vote_used, s.died_in_phase, s.traveller_departed_at, s.traveller_type,
            exists (select 1 from night_prompts np where np.game_id = s.game_id and np.phase = s.died_in_phase
                    and np.seat_id = s.id and np.kind = 'dusk' and not np.alive_at_dusk) as dead_at_dusk_before_death
     from seats s where s.game_id = $1 order by s.seat_number`,
    [gameId]);
  const grants = await abilityGrants(tx, gameId, dayOf(day), rows.filter(s => !s.traveller_departed_at)
    .map(s => ({ seatId: s.id, characterId: s.current_character_id, travellerType: s.traveller_type })));
  const effects = effectsInPlay(active, rows.filter(r => !r.traveller_departed_at).map(r => ({
    seatId: r.id, seatNumber: r.seat_number, characterId: r.current_character_id, shownCharacterId: null,
    alignment: r.current_alignment ?? getCharacter(r.current_character_id).defaultAlignment,
    alive: r.is_alive, aliveAtDusk: r.is_alive, ...grants.get(r.id),
  })));
  const seats: DaySeatRow[] = rows.map(r => ({
    seatId: r.id, seatNumber: r.seat_number, characterId: r.current_character_id,
    alive: r.is_alive && !r.traveller_departed_at, publiclyAlive: r.publicly_alive && !r.traveller_departed_at,
    departedAt: r.traveller_departed_at, travellerType: r.traveller_type,
    ...grants.get(r.id),
    alignment: r.current_alignment ?? getCharacter(r.current_character_id).defaultAlignment,
    impaired: isImpaired(r.id, effects), effects, playerId: r.player_id, channelKey: r.channel_key, ghostVoteUsed: r.ghost_vote_used,
    diedInPhase: r.died_in_phase, deadAtDuskBeforeDeath: r.dead_at_dusk_before_death,
  }));
  const { weights, tokens } = await ballotEffects(tx, gameId, day, seats);
  for (const seat of seats) {
    seat.voteWeight = weights.get(seat.seatId);
    seat.beggarTokens = tokens.get(seat.seatId);
  }
  return seats;
}

/** The current day phase, or INVALID_STATE. */
export function requireDay(game: NightGame): string {
  if (game.status !== 'in_progress' || !game.current_phase?.startsWith('D')) throw new AppError('INVALID_STATE', 'It is not day');
  return game.current_phase;
}

export async function lockDay(tx: Db, gameId: string): Promise<{ game: NightGame; phase: string; day: number; seats: DaySeatRow[] }> {
  const game = await lockNightGame(tx, gameId);
  const phase = requireDay(game);
  const day = nightNumber(phase);
  return { game, phase, day, seats: await daySeats(tx, gameId, day) };
}

export function seatOf(seats: DaySeatRow[], seatId: string): DaySeatRow {
  const s = isUuid(seatId) ? seats.find(x => x.seatId === seatId && !x.departedAt) : undefined;
  if (!s) throw new AppError('BAD_REQUEST', 'That player is not in this game');
  return s;
}

export interface NomRow {
  id: string; phase: string; nominator_id: string | null; nominee_id: string; vote_count: number; alive_count: number; threshold_needed: number;
  on_the_block: boolean; executed: boolean;
  executed_player_id: string | null;
  additional_execution: boolean;
  judgment: 'pass' | 'fail' | null;
  tallied_at: Date | string | null;
  /** A phone vote (online games): when it started and closed, and who votes in order (seat ids). */
  voting_started_at: Date | string | null; voting_closed_at: Date | string | null; voting_order: string[] | null;
  voting_departures: Record<string, string>;
  nominee_departed: boolean;
}

export async function nominationsOn(tx: Db, gameId: string, phase: string): Promise<NomRow[]> {
  const { rows } = await tx.query<NomRow>(
    `select n.id, n.phase, n.nominator_id, n.nominee_id, n.vote_count, n.alive_count, n.threshold_needed, n.on_the_block, n.executed,
            n.voting_started_at, n.voting_closed_at, n.voting_order, n.voting_departures,
            n.executed_player_id, n.additional_execution, n.judgment, n.tallied_at,
            s.traveller_departed_at is not null as nominee_departed
     from nominations n join seats s on s.game_id = n.game_id and s.player_id = n.nominee_id
     where n.game_id = $1 and n.phase = $2 order by n.created_at, n.id`,
    [gameId, phase]);
  return rows;
}

/** Keeps "on the block" right on every nomination of the day. */
export async function recomputeBlock(tx: Db, gameId: string, phase: string): Promise<void> {
  const additional = await executionDoneOn(tx, gameId, phase);
  const noms = await nominationsOn(tx, gameId, phase);
  if (additional && !noms.some(n => n.additional_execution)) return;
  const eligible = noms.filter(n => n.additional_execution === additional && !n.nominee_departed && n.judgment !== 'fail');
  if (eligible.some(n => n.executed)) return;
  const winner = onTheBlock(eligible.map(n => ({ id: n.id, voteCount: n.vote_count, threshold: n.threshold_needed })));
  await tx.query('update nominations set on_the_block = (id = $3) where game_id = $1 and phase = $2 and additional_execution = $4',
    [gameId, phase, winner ?? '00000000-0000-0000-0000-000000000000', additional]);
}

/** Who was executed today, including a Virgin trigger recorded without a new death. */
export async function executedPlayerOn(tx: Db, gameId: string, phase: string): Promise<string | null> {
  const { rows: [{ player_id }] } = await tx.query<{ player_id: string | null }>(
    `select coalesce(
       (select coalesce(executed_player_id, nominee_id) from nominations where game_id = $1 and phase = $2 and executed order by additional_execution desc limit 1),
       (select target_id from day_abilities where game_id = $1 and phase = $2 and result = 'virgin_triggered' and target_id is not null limit 1),
       (select player_id from deaths where game_id = $1 and phase = $2 and cause = 'virgin_trigger' limit 1),
       (select target_id from day_abilities where game_id = $1 and phase = $2 and result = 'storyteller_execution' limit 1)
     ) as player_id`,
    [gameId, phase]);
  return player_id;
}

/** Whether today's one execution has happened (a Virgin trigger counts). */
export async function executionDoneOn(tx: Db, gameId: string, phase: string): Promise<boolean> {
  return (await executedPlayerOn(tx, gameId, phase)) !== null;
}

/** Whether a recorded day ability is a day shot (the Slayer's). */
const isDayShot = (characterId: string) => !!moduleFor(characterId).dayShot;

/**
 * The game's characters whose module has this day hook: `dayShot` (the Slayer) or `onNominated`
 * (the Virgin). Their day_abilities rows are recorded under these character ids.
 */
async function dayAbilityIds(tx: Db, gameId: string, hook: 'dayShot' | 'onNominated'): Promise<string[]> {
  const { rows: [g] } = await tx.query<{ script_id: string; custom_role_ids: string[] | null }>(
    'select script_id, custom_role_ids from games where id = $1', [gameId]);
  return charactersForScript(g.script_id, g.custom_role_ids).map(c => c.id).filter(id => !!moduleFor(id)[hook]);
}

/** Whether a nomination of this player happened before the given one, at any point in the game. */
async function nominatedBefore(tx: Db, gameId: string, nomineePlayerId: string, nominationId: string): Promise<boolean> {
  const { rows } = await tx.query(
    `select 1 from nominations n, nominations me
     where me.id = $3 and n.game_id = $1 and n.nominee_id = $2 and n.id <> me.id
       and (n.created_at, n.id) < (me.created_at, me.id) limit 1`,
    [gameId, nomineePlayerId, nominationId]);
  return rows.length > 0;
}

/** How many players the table knows as alive. */
const publicCount = (seats: DaySeatRow[]) => seats.filter(s => s.publiclyAlive).length;

type DayAbilityRow = { id: string; player_id: string; character_id: string; target_id: string | null; result: string; phase: string };

async function loadDayAbilities(tx: Db, gameId: string): Promise<DayAbilityRow[]> {
  const { rows } = await tx.query<DayAbilityRow>(
    'select id, player_id, character_id, target_id, result::text as result, phase from day_abilities where game_id = $1', [gameId]);
  return rows;
}

/** The same ruling controls the day log, the phone vote and the Storyteller's confirmation. */
async function nominationRuling(tx: Db, gameId: string, n: NomRow, nominee: DaySeatRow, nominator?: DaySeatRow,
  abilities?: DayAbilityRow[]): Promise<VirginView | null> {
  if (!nominator || !moduleFor(nominee.characterId).onNominated) return null;
  const before = await nominatedBefore(tx, gameId, n.nominee_id, n.id);
  const recorded = (abilities ?? await loadDayAbilities(tx, gameId)).find(a =>
    a.character_id === nominee.characterId && a.player_id === n.nominee_id && a.target_id === n.nominator_id && a.phase === n.phase);
  return { ...virginTrigger(nominee, nominator, before), recorded: (recorded?.result as VirginView['recorded']) ?? null };
}

export async function requireNominationVote(tx: Db, gameId: string, n: NomRow, seats: DaySeatRow[]): Promise<void> {
  const nominee = seats.find(s => s.playerId === n.nominee_id)!;
  const nominator = seats.find(s => s.playerId === n.nominator_id);
  const ruling = await nominationRuling(tx, gameId, n, nominee, nominator);
  if (ruling?.recorded === 'virgin_triggered') throw new AppError('INVALID_STATE', 'The nominator was executed. There is no vote.');
  if (ruling && !ruling.recorded && (ruling.triggers || ruling.registrationPossible)) {
    throw new AppError('INVALID_STATE', 'Resolve the nomination ability before voting.');
  }
}

function dayShotSpent(seat: DaySeatRow, phase: string, records: DayAbilityRow[]): boolean {
  const personal = records.filter(row => row.player_id === seat.playerId && isDayShot(row.character_id));
  const today = personal.filter(row => row.phase === phase).length;
  if (seat.repeatAbility) return today >= (personal.some(row => row.phase !== phase) ? 1 : 2);
  if (seat.regainedAbility) return today >= 1;
  return personal.length > 0;
}

/** A Moonchild can make one choice after each death and correct it on the day it was recorded. */
function moonchildCanPick(seat: DaySeatRow, phase: string, abilities: DayAbilityRow[]): boolean {
  if (seat.departedAt || seat.alive || seat.deadAtDuskBeforeDeath || !seat.diedInPhase || !moduleFor(seat.characterId).picksWhenDead) return false;
  const died = phaseRank(seat.diedInPhase);
  return !abilities.some(a => a.player_id === seat.playerId && a.character_id === seat.characterId
    && a.result === 'moonchild_pick' && a.phase !== phase && phaseRank(a.phase) >= died);
}

/** The saved extension holds from the fatal execution through the following day. */
export async function extraDayOn(tx: Db, gameId: string, phase: string, scriptId: string): Promise<DayView['extraDay']> {
  if (scriptId !== CUSTOM_SCRIPT_ID && !scriptExtendsGame(charactersForScript(scriptId))) return null;
  const { rows } = await tx.query<{ phase: string; source_character_id: string; ends_phase: string }>(
    `select phase, source_character_id, ends_phase from status_effects
     where game_id = $1 and effect = 'used' and source_character_id is not null and ends_phase is not null`, [gameId]);
  const now = phaseRank(phase);
  const active = rows.find(r => phaseRank(r.phase) <= now && now <= phaseRank(r.ends_phase) && moduleOrNull(r.source_character_id)?.extendsGame);
  return active ? { endsOnPhase: active.ends_phase } : null;
}

/** The latest pair the Storyteller picked, read from what the other twin was told. Null once the Evil Twin is dead or someone else. */
async function twinsFor(db: Db, gameId: string, seats: DaySeatRow[]): Promise<NonNullable<DayView['twins']> | null> {
  const holder = (s: DaySeatRow) => s.alive && !!moduleOrNull(s.characterId)?.hasTwin;
  const twinIds = [...new Set(seats.filter(holder).map(s => s.characterId))];
  if (!twinIds.length) return null;
  const ended = new Set<string>();
  for (const pair of (await twinPairs(db, gameId, twinIds)).reverse()) {
    if (pair.other === null) ended.add(pair.holder);
    if (ended.has(pair.holder)) continue;
    const mine = seats.find(s => s.playerId === pair.holder && holder(s));
    const other = seats.find(s => s.playerId === pair.other);
    if (!mine || !other) continue;
    const { good, evil } = twinSides(mine, other);
    return { evilSeatId: evil.seatId, goodSeatId: good.seatId, holderSeatId: mine.seatId, sameSide: good.alignment === evil.alignment };
  }
  return null;
}

/** Only the Storyteller sees the choices that still matter this morning. */
async function choicesForDay(db: Db, gameId: string, day: number, seats: DaySeatRow[], aliveCount: number) {
  const actors = seats.filter(s => (s.alive || s.regainedAbility) && !s.impaired && moduleFor(s.characterId).dayChoice);
  if (!actors.length) return [];
  const byPlayer = new Map(seats.map(s => [s.playerId, s]));
  const { rows } = await db.query<{
    player_id: string; character_id_used: string; target_1_id: string; target_character_id: string | null;
  }>(
    `select player_id, character_id_used, target_1_id, target_character_id from night_actions
     where game_id = $1 and (phase = $2 or repeat_phase = $2 or after_swap_phase = $2)
       and player_id = any($3::uuid[]) and ability_worked and target_1_id is not null
     order by submitted_at`, [gameId, `N${day}`, actors.map(s => s.playerId)]);
  return rows.flatMap(r => {
    const actor = byPlayer.get(r.player_id);
    const target = byPlayer.get(r.target_1_id);
    const kind = moduleFor(r.character_id_used).dayChoice;
    if (!kind || actor?.characterId !== r.character_id_used || !target || target.departedAt) return [];
    if (kind === 'curse' && aliveCount <= 3) return [];
    return [{ kind, seatId: actor.seatId, targetSeatId: target.seatId, ...(r.target_character_id ? { characterId: r.target_character_id } : {}) }];
  });
}

/** The ST's day log, or null outside the day. */
export async function dayView(db: Db, gameId: string): Promise<DayView | null> {
  const { rows: [game] } = await db.query<{
    status: string; current_phase: string | null; logging_level: 'light' | 'full'; play_mode: 'in_person' | 'online'; script_id: string; custom_role_ids: string[] | null;
  }>(
    'select status, current_phase, logging_level, play_mode::text as play_mode, script_id, custom_role_ids from games where id = $1', [gameId]);
  if (!game || game.status !== 'in_progress' || !game.current_phase?.startsWith('D')) return null;
  const phase = game.current_phase;
  const day = nightNumber(phase);
  const seats = await daySeats(db, gameId, day);
  const seatByPlayer = new Map(seats.map(s => [s.playerId, s]));
  const aliveCount = publicCount(seats);
  const voudon = activeTraveller(seats, 'voudon')?.seatId;
  const beggar = activeTraveller(seats, 'beggar');
  const gunslinger = seats.some(s => s.travellerType === 'gunslinger' && s.alive && !s.departedAt);

  const noms = await nominationsOn(db, gameId, phase);
  const { rows: votes } = await db.query<Ballot & { nomination_id: string }>(
    `select v.nomination_id, v.voter_id, v.voted_yes, v.voted_at, v.weight from votes v join nominations n on n.id = v.nomination_id
     where n.game_id = $1 and n.phase = $2`, [gameId, phase]);
  const abilities = await loadDayAbilities(db, gameId);
  const today = abilities.filter(a => a.phase === phase);

  const nominations: NominationView[] = [];
  for (const n of noms) {
    const nominator = n.nominator_id ? seatByPlayer.get(n.nominator_id) : undefined;
    const nominee = seatByPlayer.get(n.nominee_id)!;
    const virgin = await nominationRuling(db, gameId, n, nominee, nominator, today);
    const mine = votes.filter(v => v.nomination_id === n.id);
    const live = n.voting_started_at && !n.voting_closed_at ? phoneVoteState(n, seats, mine, new Date()) : null;
    const hands = live && supportsHandSignals(game.script_id, game.custom_role_ids)
      ? await raisedHands(db, gameId, n, seats, live.clock) : [];
    nominations.push({
      id: n.id, nominatorSeatId: nominator?.seatId ?? null, nomineeSeatId: nominee.seatId, voteCount: n.vote_count,
      threshold: n.threshold_needed, aliveCount: n.alive_count, onTheBlock: n.on_the_block, executed: n.executed,
      ...(n.executed_player_id ? { executedSeatId: seatByPlayer.get(n.executed_player_id)?.seatId } : {}),
      ...(n.additional_execution ? { additionalExecution: true } : {}),
      ...(n.judgment ? { judgment: n.judgment } : {}),
      ...(n.tallied_at && gunslinger ? { tallied: true } : {}),
      yesSeatIds: game.logging_level === 'full' || beggar ? mine.filter(v => v.voted_yes).map(v => seatByPlayer.get(v.voter_id)!.seatId) : null,
      ...(live ? { liveVoteCount: live.voteCount } : {}),
      ...(hands.length ? { raisedSeatIds: hands } : {}),
      virgin,
      phoneVote: game.play_mode !== 'online' ? null : n.voting_closed_at ? 'closed' : n.voting_started_at ? 'open' : 'not_started',
    });
  }

  const { rows: deaths } = await db.query<{ id: string; player_id: string; cause: string; phase: string }>(
    `select id, player_id, cause::text as cause, phase from deaths d where game_id = $1 and phase in ($2, $3) and ${DEATH_STANDS_SQL}`,
    [gameId, phase, `N${day}`]);
  const diedLastNight = deaths.filter(d => d.phase === `N${day}`).flatMap(d => {
    const seat = seatByPlayer.get(d.player_id);
    return seat && !seat.deadAtDuskBeforeDeath ? [seat.seatId] : [];
  });

  const executionDone = await executionDoneOn(db, gameId, phase);
  const block = noms.find(n => n.on_the_block && !n.executed && n.additional_execution === executionDone);
  const nominee = block ? seatByPlayer.get(block.nominee_id) : undefined;
  const scapegoat = activeTraveller(seats, 'scapegoat');
  const state = nominee ? await stateNow(db, gameId, phase, seats) : null;
  const preview = nominee && state ? executionResult(state.seats, nominee.seatId, state.effects, phase) : null;
  const scarletWoman = nominee && getCharacter(nominee.characterId).team === 'demon'
    && preview?.dies && !appearsDead(nominee.seatId, preview.effects)
    ? demonSuccessor(seats, nominee.seatId, seats.filter(s => s.alive).length) : null;
  const survivor = today.find(a => a.result === 'execution_survived');
  const noExecutionWarning = !executionDone && seats.find(s => s.alive && !s.impaired && moduleFor(s.characterId).needsDailyExecution)?.characterId;
  const twins = await twinsFor(db, gameId, seats);
  const nightChoices = await choicesForDay(db, gameId, day, seats, aliveCount);
  const masterVotes = masterVotesFor(seats);

  return {
    phase,
    aliveCount,
    threshold: activeTraveller(seats, 'voudon') ? 1 : voteThreshold(aliveCount),
    loggingLevel: game.logging_level,
    playMode: game.play_mode,
    diedLastNightSeatIds: [...new Set(diedLastNight)],
    nominations,
    exiles: await exilesOn(db, gameId, phase),
    deathsToday: deaths.filter(d => d.phase === phase).map(d => ({ deathId: d.id, seatId: seatByPlayer.get(d.player_id)!.seatId, cause: d.cause })),
    executionDone,
    ...(masterVotes.length ? { masterVotes } : {}),
    ...(noExecutionWarning ? { noExecutionWarning } : {}),
    ...(twins ? { twins } : {}),
    ...(nightChoices.length ? { nightChoices } : {}),
    execution: { needsChoice: preview?.needsChoice ?? null },
    executionScarletWomanSeatId: scarletWoman?.seatId ?? null,
    ...(activeTraveller(seats, 'bishop') ? { bishopNeedsNominee: bishopNeedsNominee(seats, noms) } : {}),
    ...(executionDone && !activeTraveller(seats, 'bishop') && activeTraveller(seats, 'butcher') && !noms.some(n => n.additional_execution)
      ? { butcherSeatId: activeTraveller(seats, 'butcher')?.seatId } : {}),
    ...(voudon || beggar ? { travellerVoters: { eligible: seats.filter(s => mayCastBallot(s, voudon)).map(s => s.seatId),
      namedVotesRequired: !!beggar } } : {}),
    ...(seats.some(s => s.voteWeight !== undefined) ? {
      voteWeights: Object.fromEntries(seats.filter(s => s.voteWeight !== undefined).map(s => [s.seatId, s.voteWeight!])),
    } : {}),
    ...(seats.some(s => (s.voteWeight ?? 1) < 0) ? { minimumVoteTotal: seats.filter(s => mayCastBallot(s, voudon))
      .reduce((sum, s) => sum + Math.min(0, s.voteWeight ?? 1), 0) } : {}),
    ...(nominee && scapegoat && mayUseScapegoat(scapegoat, nominee) ? { scapegoatSeatId: scapegoat.seatId } : {}),
    survivedExecutionSeatId: survivor ? seatByPlayer.get(survivor.player_id)?.seatId ?? null : null,
    extraDay: await extraDayOn(db, gameId, phase, game.script_id),
    gossipStatements: seats.flatMap(s => {
      if (!moduleFor(s.characterId).dayStatement) return [];
      const result = GOSSIP_RESULTS.find(result => today.some(a => a.character_id === s.characterId && a.player_id === s.playerId && a.result === result)) ?? null;
      return s.publiclyAlive || result !== null ? [{ seatId: s.seatId, result }] : [];
    }),
    moonchildPicks: seats.filter(s => moonchildCanPick(s, phase, abilities)).map(s => {
      const pick = today.find(a => a.character_id === s.characterId && a.player_id === s.playerId && a.result === 'moonchild_pick');
      return { seatId: s.seatId, targetSeatId: seatByPlayer.get(pick?.target_id ?? '')?.seatId ?? null };
    }),
    impairedSeatIds: seats.filter(s => s.impaired).map(s => s.seatId),
    conditions: conditionsBySeat({ seats, effects: seats[0]?.effects ?? [] }),
    slayerUsedSeatIds: seats.filter(s => dayShotSpent(s, phase, abilities)).map(s => s.seatId),
    shotsToday: abilities.filter(a => isDayShot(a.character_id) && a.phase === phase).map(a => ({
      abilityId: a.id, shooterSeatId: seatByPlayer.get(a.player_id)!.seatId,
      targetSeatId: seatByPlayer.get(a.target_id ?? '')?.seatId ?? '', hit: a.result === 'slayer_hit',
    })),
  };
}

/** A nomination: the threshold is fixed from the players the table knows as alive right now. */
export async function addNomination(
  db: Db, gameId: string, nominatorSeatId: string | null, nomineeSeatId: string, opts: { byPhone?: boolean } = {},
): Promise<Rings & { nominationId: string }> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const nominator = nominatorSeatId ? seatOf(seats, nominatorSeatId) : null;
    const nominee = seatOf(seats, nomineeSeatId);
    const bishop = activeTraveller(seats, 'bishop');
    if (bishop && nominator) throw new AppError('BAD_REQUEST', 'Only the Storyteller may nominate while the Bishop has their ability');
    if ((!bishop || opts.byPhone) && !nominator) throw new AppError('BAD_REQUEST', 'Choose a player to nominate');
    if (nominator && !nominator.publiclyAlive) throw new AppError('BAD_REQUEST', 'Dead players cannot nominate');
    if (getCharacter(nominee.characterId).team === 'traveller') {
      throw new AppError('BAD_REQUEST', 'Travellers are exiled by the group separately from nominations');
    }
    const noms = await nominationsOn(tx, gameId, phase);
    const done = await executionDoneOn(tx, gameId, phase);
    const butcher = activeTraveller(seats, 'butcher');
    const additional = done && !!butcher && butcher.seatId === nominator?.seatId;
    if (additional && noms.some(n => n.additional_execution)) throw new AppError('BAD_REQUEST', 'The Butcher has already made their extra nomination');
    if (done && butcher && !additional) throw new AppError('BAD_REQUEST', 'Only the Butcher may nominate after the execution');
    if (done && opts.byPhone && !additional) throw new AppError('INVALID_STATE', 'Today’s execution is done.');
    if (!additional && nominator && noms.some(n => n.nominator_id === nominator.playerId)) {
      throw new AppError('BAD_REQUEST', 'They have already nominated today');
    }
    if (!additional && noms.some(n => n.nominee_id === nominee.playerId)) throw new AppError('BAD_REQUEST', 'They have already been nominated today');
    const alive = publicCount(seats);
    const { rows: [n] } = await tx.query<{ id: string }>(
      `insert into nominations (game_id, phase, nominator_id, nominee_id, vote_count, alive_count, threshold_needed, additional_execution)
       values ($1, $2, $3, $4, 0, $5, $6, $7) returning id`,
      [gameId, phase, nominator?.playerId ?? null, nominee.playerId, alive, activeTraveller(seats, 'voudon') ? 1 : voteThreshold(alive), additional]);
    await recomputeBlock(tx, gameId, phase);
    await logEvent(tx, {
      gameId, phase, actor: opts.byPhone ? `seat:${nominatorSeatId}` : 'st', type: 'nomination', payload: { nominationId: n.id, nominatorSeatId, nomineeSeatId },
    });
    // Online, the whole table sees nominations.
    return { ring: game.play_mode === 'online' ? everyone(game, seats) : [game.st_channel_key], nominationId: n.id };
  });
}

export function bishopNeedsNominee(seats: DaySeatRow[], noms: NomRow[]): boolean {
  const bishop = activeTraveller(seats, 'bishop');
  if (!bishop) return false;
  const opposite = seats.filter(seat => !seat.departedAt && seat.travellerType === null
    && getCharacter(seat.characterId).team !== 'traveller' && seat.alignment !== bishop.alignment);
  return opposite.length > 0 && !noms.some(n => n.nominator_id === null && opposite.some(s => s.playerId === n.nominee_id));
}

export async function nominationToday(tx: Db, gameId: string, phase: string, nominationId: string): Promise<NomRow> {
  const n = isUuid(nominationId) ? (await nominationsOn(tx, gameId, phase)).find(x => x.id === nominationId) : undefined;
  if (!n) throw new AppError('NOT_FOUND', 'Nomination not found');
  return n;
}

/** Undoes the ghost votes this nomination used, and removes its vote rows. */
async function clearVotes(tx: Db, nominationId: string): Promise<void> {
  await tx.query(
    `update seats set ghost_vote_used = false
     where (game_id, player_id) in (
       select n.game_id, v.voter_id from votes v join nominations n on n.id = v.nomination_id
       where v.nomination_id = $1 and v.was_ghost_vote and v.voted_yes)`,
    [nominationId]);
  await tx.query('delete from votes where nomination_id = $1', [nominationId]);
}

/** The vote count (light) or each yes vote (full). Dead players vote with their one ghost vote. */
export type VotesInput = { count: number } | { delta: number } | { yesSeatIds: string[] };

/**
 * The vote count (light), one more or one fewer (each tap, applied under the game lock so fast
 * taps all count), or each yes vote (full). Dead players vote with their one ghost vote; a vote
 * recorded while the voter was alive stays a living vote when the list is entered again.
 */
export async function setVotes(db: Db, gameId: string, nominationId: string, input: VotesInput): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase } = await lockDay(tx, gameId);
    const n = await nominationToday(tx, gameId, phase, nominationId);
    if (n.executed) throw new AppError('INVALID_STATE', 'This nomination has already been executed');
    if (n.judgment) throw new AppError('INVALID_STATE', 'The Judge has already ruled on this nomination');
    if (n.voting_started_at && !n.voting_closed_at) throw new AppError('INVALID_STATE', 'The phones are still voting on this one');
    // A yes that wasn't a ghost vote proves the voter was alive when they voted.
    const { rows: before } = await tx.query<{ voter_id: string; voted_yes: boolean; was_ghost_vote: boolean }>(
      'select voter_id, voted_yes, was_ghost_vote from votes where nomination_id = $1', [n.id]);
    const votedWhileAlive = new Set(before.filter(v => v.voted_yes && !v.was_ghost_vote).map(v => v.voter_id));
    const priorYes = new Set(before.filter(v => v.voted_yes).map(v => v.voter_id));
    await clearVotes(tx, n.id);
    const seats = await daySeats(tx, gameId, nightNumber(phase));
    await requireNominationVote(tx, gameId, n, seats);
    const voudon = activeTraveller(seats, 'voudon')?.seatId;
    const living = (s: DaySeatRow) => s.publiclyAlive || votedWhileAlive.has(s.playerId);
    const voters = seats.filter(s => s.departedAt ? priorYes.has(s.playerId) : mayCastBallot(s, voudon, living(s)));
    let count: number;
    if ('count' in input || 'delta' in input) {
      if (activeTraveller(seats, 'beggar')) throw new AppError('BAD_REQUEST', 'Record who voted when the Beggar is in play');
      count = 'count' in input ? input.count : n.vote_count + input.delta;
      const altered = voudon || voters.some(v => v.voteWeight !== undefined && v.voteWeight !== 1);
      const maxVotes = Math.max(n.vote_count, altered ? voters.reduce((sum, v) => sum + Math.max(0, v.voteWeight ?? 1), 0)
        : seats.filter(s => !s.departedAt).length);
      const minVotes = Math.min(0, n.vote_count, voters.reduce((sum, v) => sum + Math.min(0, v.voteWeight ?? 1), 0));
      if (!Number.isInteger(count) || count < minVotes || count > maxVotes) {
        throw new AppError('BAD_REQUEST', `Votes must be between ${minVotes} and ${maxVotes}`);
      }
    } else {
      const yes = input.yesSeatIds;
      if (new Set(yes).size !== yes.length || yes.some(id => !voters.some(v => v.seatId === id))) {
        throw new AppError('BAD_REQUEST', 'One or more of those players cannot vote on this nomination');
      }
      count = 0;
      for (const v of voters) {
        const votedYes = yes.includes(v.seatId);
        const ghost = votedYes && !living(v) && !voudon;
        const spendBeggar = votedYes && living(v) && v.beggarTokens !== undefined;
        const weight = v.voteWeight ?? 1;
        await tx.query(
          'insert into votes (nomination_id, voter_id, voted_yes, was_ghost_vote, weight, beggar_spent_at) values ($1, $2, $3, $4, $5, case when $6 then now() else null end)',
          [n.id, v.playerId, votedYes, ghost, weight, spendBeggar]);
        if (ghost) await tx.query('update seats set ghost_vote_used = true where id = $1', [v.seatId]);
        if (votedYes) count += weight;
      }
    }
    const threshold = n.tallied_at ? n.threshold_needed : voudon ? 1 : voteThreshold(n.alive_count);
    await tx.query('update nominations set vote_count = $2, tallied_at = coalesce(tallied_at, clock_timestamp()), threshold_needed = $3 where id = $1',
      [n.id, count, threshold]);
    await recomputeBlock(tx, gameId, phase);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'votes', payload: { nominationId, ...input } });
    return { ring: [game.st_channel_key] };
  });
}

export async function deleteNomination(db: Db, gameId: string, nominationId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const n = await nominationToday(tx, gameId, phase, nominationId);
    if (n.executed || (n.nominator_id && await virginDeath(tx, gameId, phase, n.nominator_id))) throw new AppError('INVALID_STATE', 'Undo the execution first');
    // The nominee's recorded nomination ability (the Virgin's), if they have one.
    const nominee = seats.find(s => s.playerId === n.nominee_id)!;
    if (moduleFor(nominee.characterId).onNominated) {
      await tx.query(
        'delete from day_abilities where game_id = $1 and phase = $2 and character_id = $5 and player_id = $3 and target_id = $4',
        [gameId, phase, n.nominee_id, n.nominator_id, nominee.characterId]);
    }
    await clearVotes(tx, n.id);
    if (n.judgment) await forgetJudgment(tx, gameId, phase, n.id);
    await tx.query('delete from nominations where id = $1', [n.id]);
    await recomputeBlock(tx, gameId, phase);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'nomination_deleted', payload: { nominationId } });
    return { ring: [game.st_channel_key] };
  });
}

export async function setLoggingLevel(db: Db, gameId: string, level: 'light' | 'full'): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.status === 'ended') throw new AppError('INVALID_STATE', 'The game has ended');
    const { rows: [m] } = await tx.query<{ play_mode: string }>('select play_mode::text as play_mode from games where id = $1', [gameId]);
    if (m.play_mode === 'online' && level !== 'full') throw new AppError('INVALID_STATE', 'Online games record every vote');
    await tx.query('update games set logging_level = $2 where id = $1', [gameId, level]);
    await logEvent(tx, { gameId, phase: game.current_phase, actor: 'st', type: 'logging_level', payload: { level } });
    return { ring: [game.st_channel_key] };
  });
}

/** The ST marks a dead player's ghost vote as used (or not). Their phone shows it. */
export async function setGhostVote(db: Db, gameId: string, seatId: string, used: boolean): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.status !== 'in_progress') throw new AppError('INVALID_STATE', 'The game is not running');
    const { rows: [s] } = isUuid(seatId)
      ? await tx.query<{ channel_key: string }>(`update seats set ghost_vote_used = $3
          where id = $1 and game_id = $2 and traveller_departed_at is null returning channel_key`, [seatId, gameId, used])
      : { rows: [] as { channel_key: string }[] };
    if (!s) throw new AppError('BAD_REQUEST', 'That player is not in this game');
    await logEvent(tx, { gameId, phase: game.current_phase, actor: 'st', type: 'ghost_vote', payload: { seatId, used } });
    return { ring: [s.channel_key, game.st_channel_key, game.table_channel_key] };
  });
}

// ---------------------------------------------------------------- deaths by day

/**
 * Saves a death that has no night step, and the seat as it then is. `sourceCharacterId`: the
 * character whose ability caused the death (null for an execution or the ST's call). Pass `state`,
 * the game just before the death, and a player whose ability turns it into one that only seems to
 * happen (the Zombuul) gets the effects that say so and stays alive; without it every death is real.
 */
export async function killSeat(
  tx: Db, gameId: string, phase: string, seat: DaySeatRow, cause: DeathCause, causedByPlayerId: string | null, sourceCharacterId: string | null,
  state?: NightState,
): Promise<string[]> {
  await tx.query(
    'insert into deaths (game_id, phase, player_id, cause, caused_by_player_id, source_character_id) values ($1, $2, $3, $4, $5, $6)',
    [gameId, phase, seat.playerId, cause, causedByPlayerId, sourceCharacterId]);
  const seeming = state && seemingDeath({ seatId: seat.seatId, cause, sourceCharacterId: sourceCharacterId ?? '', sourceSeatId: null }, state);
  if (seeming) {
    const effectIds: string[] = [];
    for (const e of seeming) {
      effectIds.push(await writeEffect(tx, {
        gameId, phase, playerId: seat.playerId, effect: e.effect, endsPhase: null, sourcePlayerId: seat.playerId, sourceCharacterId: e.sourceCharacterId, stepActionId: null,
      }));
    }
    return effectIds;
  }
  await tx.query('update seats set is_alive = false, died_in_phase = $2, death_cause = $3 where id = $1', [seat.seatId, phase, cause]);
  if (cause !== 'exile') await cancelOpenExile(tx, gameId, seat.playerId);
  return [];
}

/**
 * The game as it stands right now, as the death rules read it. At night that is the night so far,
 * with the Storyteller's own poison calls in it, which no row holds before dawn.
 */
export async function stateNow(tx: Db, gameId: string, phase: string, seats: DaySeatRow[]): Promise<NightState> {
  const snapshot = phase.startsWith('N') ? await loadSnapshot(tx, gameId, phase) : [];
  if (snapshot.length > 0) {
    const night = await loadNight(tx, gameId, phase, snapshot);
    return buildNightState(night, night.steps.length);
  }
  return {
    night: nightNumber(phase), effects: seats[0]?.effects ?? [],
    seats: seats.filter(s => !s.departedAt).map(s => ({
      seatId: s.seatId, seatNumber: s.seatNumber, characterId: s.characterId, shownCharacterId: null,
      abilityCharacterId: s.abilityCharacterId, regainedAbility: s.regainedAbility, repeatAbility: s.repeatAbility,
      alignment: s.alignment, aliveAtDusk: s.alive, alive: s.alive,
    })),
  };
}

/** In Trouble Brewing a healthy Scarlet Woman takes over automatically when the Imp dies. */
async function scarletWomanTakeover(
  tx: Db, gameId: string, phase: string, seats: DaySeatRow[], deadDemon: DaySeatRow, requested: boolean, scriptId?: string,
): Promise<boolean> {
  if (!requested && (scriptId !== 'trouble-brewing' || moduleOrNull(deadDemon.characterId)?.stepBox !== 'kill')) return false;
  const next = demonSuccessor(seats, deadDemon.seatId, seats.filter(s => s.alive).length);
  const sw = seats.find(s => s.seatId === next?.seatId);
  if (!next || !sw || getCharacter(deadDemon.characterId).team !== 'demon') {
    if (!requested) return false;
    throw new AppError('BAD_REQUEST', 'The Scarlet Woman can only take over from the Demon with 5 or more alive');
  }
  // The row is credited to the ability that took over (the Scarlet Woman's own character).
  await tx.query(
    `insert into role_changes (game_id, phase, player_id, from_character_id, to_character_id, from_alignment, to_alignment, cause, source_character_id)
     values ($1, $2, $3, $4, $5, 'evil', 'evil', 'scarlet_woman', $4)`,
    [gameId, phase, sw.playerId, sw.characterId, next.becomesCharacterId]);
  await tx.query(`update seats set current_character_id = $2, current_alignment = 'evil' where id = $1`, [sw.seatId, next.becomesCharacterId]);
  return true;
}

export const everyone = (game: NightGame, seats: DaySeatRow[]) => [...seats.map(s => s.channelKey), game.st_channel_key, game.table_channel_key];

type ExecutionRecords = { effectIds?: string[]; survivalId?: string; onlySeems?: true };

export type ExecutionOptions = { scarletWomanTakesOver: boolean; survives?: boolean; substituteSeatId?: string };

/** Executes the player on the block, including the Butcher's separate nomination. */
export async function execute(
  db: Db, gameId: string, nominationId: string, opts: ExecutionOptions,
): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const n = await nominationToday(tx, gameId, phase, nominationId);
    await executeLocked(tx, gameId, phase, seats, n, opts, game.script_id);
    return { ring: everyone(game, seats) };
  });
}

export async function executeLocked(tx: Db, gameId: string, phase: string, seats: DaySeatRow[], n: NomRow, opts: ExecutionOptions, scriptId?: string): Promise<void> {
  if ((!n.on_the_block && n.judgment !== 'pass') || n.executed || n.judgment === 'fail' || n.nominee_departed) {
    throw new AppError('INVALID_STATE', 'Only the player on the block can be executed');
  }
  const done = await executionDoneOn(tx, gameId, phase);
  if (done && !n.additional_execution) throw new AppError('INVALID_STATE', 'There has already been an execution today');
  if (!done && n.additional_execution) throw new AppError('INVALID_STATE', 'Record the first execution before the Butcher’s additional execution');
  const original = seats.find(s => s.playerId === n.nominee_id)!;
  const substitute = opts.substituteSeatId ? activeTraveller(seats, 'scapegoat') : undefined;
  if (opts.substituteSeatId && (!substitute || substitute.seatId !== opts.substituteSeatId || !mayUseScapegoat(substitute, original))) {
    throw new AppError('BAD_REQUEST', 'Choose a living and healthy Scapegoat on the same side as the nominee');
  }
  const nominee = substitute ?? original;
  const state = await stateNow(tx, gameId, phase, seats);
  const result = executionResult(state.seats, nominee.seatId, state.effects, phase, opts.survives);
  if (result.needsChoice && opts.survives === undefined) throw new AppError('INVALID_INPUT', 'Choose whether the player dies');
  if (!result.needsChoice && opts.survives === true) throw new AppError('INVALID_INPUT', 'This execution has no survival choice');
  const onlySeems = appearsDead(nominee.seatId, result.effects);
  if (opts.scarletWomanTakesOver && (!result.dies || onlySeems)) {
    throw new AppError('BAD_REQUEST', nominee.alive
      ? 'Nobody died, so the Scarlet Woman cannot take over' : 'A dead player cannot die again');
  }

  await tx.query('update nominations set executed = true, executed_player_id = $2 where id = $1', [n.id, substitute?.playerId ?? null]);
  const saved: ExecutionRecords = {};
  const effectIds = result.dies ? await killSeat(tx, gameId, phase, nominee, 'execution', null, null, state) : [];
  const tookOver = result.dies && !onlySeems && await scarletWomanTakeover(tx, gameId, phase, seats, nominee, opts.scarletWomanTakesOver, scriptId);

  // killSeat writes both marks for a seeming death. Otherwise save the protection and reaction effects here.
  if (onlySeems) saved.onlySeems = true;
  else {
    const playerBySeat = new Map(seats.map(s => [s.seatId, s.playerId]));
    for (const e of result.effects) {
      // With a successor, the Demon dying did not end the game.
      if (tookOver && result.extraDay && e.effect === 'used'
        && e.sourceCharacterId && moduleOrNull(e.sourceCharacterId)?.extendsGame) continue;
      effectIds.push(await writeEffect(tx, {
        gameId, phase, playerId: playerBySeat.get(e.seatId)!, effect: e.effect, endsPhase: e.endsPhase ?? null,
        sourcePlayerId: playerBySeat.get(e.sourceSeatId ?? '') ?? null, sourceCharacterId: e.sourceCharacterId, stepActionId: null,
      }));
    }
  }
  if (effectIds.length) saved.effectIds = effectIds;

  const blocker = result.blockedBy;
  if (!result.dies && nominee.publiclyAlive && blocker && blocker !== 'storyteller') {
    const { rows: [survival] } = await tx.query<{ id: string }>(
      `insert into day_abilities (game_id, phase, player_id, character_id, result)
       values ($1, $2, $3, $4, 'execution_survived') returning id`, [gameId, phase, nominee.playerId, blocker]);
    saved.survivalId = survival.id;
  }
  await logEvent(tx, { gameId, phase, actor: 'st', type: 'execution', payload: { nominationId: n.id, ...opts, scarletWomanTakesOver: tookOver, ...saved } });
}

function mayUseScapegoat(scapegoat: DaySeatRow, nominee: DaySeatRow): boolean {
  return scapegoat.alignment === nominee.alignment
    || (!nominee.impaired && moduleFor(nominee.characterId).registersAs?.alignment === scapegoat.alignment);
}

/** Replaces today's entry without changing earlier days' decisions. The caller holds the day lock. */
async function replaceDayRecord(tx: Db, input: {
  gameId: string; phase: string; seat: DaySeatRow; results: readonly string[]; result: string | null; targetId?: string;
}): Promise<void> {
  const { gameId, phase, seat, results, result, targetId } = input;
  const key = [gameId, phase, seat.playerId, seat.characterId];
  await tx.query(
    `delete from day_abilities where game_id = $1 and phase = $2 and player_id = $3 and character_id = $4 and result::text = any($5::text[])`,
    [...key, results]);
  if (result !== null) await tx.query(
    'insert into day_abilities (game_id, phase, player_id, character_id, result, target_id) values ($1, $2, $3, $4, $5, $6)',
    [...key, result, targetId ?? null]);
}

/** Saves the Storyteller's judgment of a public Gossip statement. Their health is judged at night. */
export async function recordGossip(db: Db, gameId: string, seatId: string, result: GossipResult | null): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const seat = seatOf(seats, seatId);
    if (!moduleFor(seat.characterId).dayStatement || (!seat.publiclyAlive && result !== null)) {
      throw new AppError('INVALID_STATE', 'Only a living Gossip can make a statement');
    }
    await replaceDayRecord(tx, { gameId, phase, seat, results: GOSSIP_RESULTS, result });
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'gossip_statement', payload: { seatId, result } });
    return { ring: [game.st_channel_key] };
  });
}

/** Saves or clears the Moonchild's choice. Living targets of either alignment are allowed. */
export async function recordMoonchildPick(db: Db, gameId: string, seatId: string, targetSeatId: string | null): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const seat = seatOf(seats, seatId);
    const abilities = await loadDayAbilities(tx, gameId);
    if (!moonchildCanPick(seat, phase, abilities)) {
      throw new AppError('INVALID_STATE', 'The Moonchild can pick after they die, once for this death');
    }
    const target = targetSeatId === null ? null : seatOf(seats, targetSeatId);
    if (target && !target.publiclyAlive) throw new AppError('INVALID_TARGETS', 'Choose a living player');
    await replaceDayRecord(tx, {
      gameId, phase, seat, results: ['moonchild_pick'], result: target ? 'moonchild_pick' : null, targetId: target?.playerId,
    });
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'moonchild_pick', payload: { seatId, targetSeatId } });
    return { ring: [game.st_channel_key] };
  });
}

/** A public Slayer shot. The ST confirms whether it hit. */
export async function recordSlayerShot(
  db: Db, gameId: string, input: { shooterSeatId: string; targetSeatId: string; hit: boolean; scarletWomanTakesOver: boolean },
): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const shooter = seatOf(seats, input.shooterSeatId);
    const target = seatOf(seats, input.targetSeatId);
    if (!shooter.publiclyAlive && !shooter.regainedAbility) throw new AppError('BAD_REQUEST', 'Dead players cannot use abilities');
    // A recorded shot is the script's day shot, whoever takes it (anyone may claim to be the Slayer).
    const shotIds = await dayAbilityIds(tx, gameId, 'dayShot');
    const ability = shooter.abilityCharacterId ?? shooter.characterId;
    const shotId = shotIds.includes(ability) ? ability : shotIds[0];
    if (!shotId) throw new AppError('BAD_REQUEST', 'Nobody in this script has a day shot');
    if (dayShotSpent(shooter, phase, await loadDayAbilities(tx, gameId))) throw new AppError('BAD_REQUEST', 'They have already used their shot');
    const shot = slayerShot(shooter, target, false);
    if (game.script_id === 'trouble-brewing' && shot.hit && !input.hit) {
      throw new AppError('INVALID_STATE', 'The Slayer hits the living Demon. Record the hit.');
    }
    const hit = input.hit && (shot.hit || shot.registrationPossible);
    await tx.query(
      `insert into day_abilities (game_id, phase, player_id, character_id, target_id, result) values ($1, $2, $3, $6, $4, $5)`,
      [gameId, phase, shooter.playerId, target.playerId, hit ? 'slayer_hit' : 'slayer_miss', shotId]);
    let tookOver = false;
    if (hit) {
      // Credited to the day shot that was taken: the shooter's own character when it has one.
      await killSeat(tx, gameId, phase, target, 'slayer_shot', shooter.playerId, shotId);
      tookOver = await scarletWomanTakeover(tx, gameId, phase, seats, target, input.scarletWomanTakesOver, game.script_id);
    } else if (input.scarletWomanTakesOver) {
      throw new AppError('BAD_REQUEST', 'Nobody died, so the Scarlet Woman cannot take over');
    }
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'slayer_shot', payload: { ...input, hit, scarletWomanTakesOver: tookOver } });
    return { ring: everyone(game, seats) };
  });
}

/** The Virgin's nomination: triggered executes the nominator (today's execution). */
export async function recordVirgin(db: Db, gameId: string, nominationId: string, triggered: boolean): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const n = await nominationToday(tx, gameId, phase, nominationId);
    const virgin = seats.find(s => s.playerId === n.nominee_id)!;
    const nominator = seats.find(s => s.playerId === n.nominator_id);
    if (!nominator) throw new AppError('BAD_REQUEST', 'The Storyteller cannot trigger this nomination ability');
    if (!moduleFor(virgin.characterId).onNominated) throw new AppError('BAD_REQUEST', 'That nominee is not the Virgin');
    const ruling = await nominationRuling(tx, gameId, n, virgin, nominator);
    if (game.script_id === 'trouble-brewing' && ruling?.triggers && !triggered) {
      throw new AppError('INVALID_STATE', 'The Virgin must execute the Townsfolk nominator.');
    }
    if (triggered) {
      if (!ruling?.triggers && !ruling?.registrationPossible) throw new AppError('INVALID_STATE', 'The nomination ability cannot trigger here.');
      if (n.voting_started_at && !n.voting_closed_at) throw new AppError('INVALID_STATE', 'The phones are still voting on this nomination.');
    }
    // A result can be changed until a death hangs off it (undo that death first).
    if (await virginDeath(tx, gameId, phase, nominator.playerId)) throw new AppError('INVALID_STATE', 'Undo the death first');
    const { rows: previous } = await tx.query<{ result: string }>(
      `delete from day_abilities where game_id = $1 and character_id = $5 and player_id = $2 and target_id = $3 and phase = $4
       returning result::text as result`,
      [gameId, virgin.playerId, nominator.playerId, phase, virgin.characterId]);
    if (triggered && (await executionDoneOn(tx, gameId, phase))) throw new AppError('INVALID_STATE', 'There has already been an execution today');
    await tx.query(
      `insert into day_abilities (game_id, phase, player_id, character_id, target_id, result) values ($1, $2, $3, $6, $4, $5)`,
      [gameId, phase, virgin.playerId, nominator.playerId, triggered ? 'virgin_triggered' : 'no_effect', virgin.characterId]);
    if (triggered && nominator.alive) await killSeat(tx, gameId, phase, nominator, 'virgin_trigger', virgin.playerId, virgin.characterId);
    if (!triggered && previous.some(a => a.result === 'virgin_triggered')) await recomputeBlock(tx, gameId, phase);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'virgin', payload: { nominationId, triggered } });
    return { ring: everyone(game, seats) };
  });
}

/** Undoes a Slayer shot recorded today, and the death it caused, if any. */
export async function undoSlayerShot(db: Db, gameId: string, abilityId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const shotIds = await dayAbilityIds(tx, gameId, 'dayShot');
    const { rows: [shot] } = isUuid(abilityId)
      ? await tx.query<{ id: string; target_id: string | null; result: string }>(
          `select id, target_id, result::text as result from day_abilities
           where id = $1 and game_id = $2 and phase = $3 and character_id = any($4::text[])`, [abilityId, gameId, phase, shotIds])
      : { rows: [] as { id: string; target_id: string | null; result: string }[] };
    if (!shot) throw new AppError('NOT_FOUND', 'Shot not found');
    const { rows: [death] } = await tx.query<DeathRow>(
      `select id, player_id, cause::text as cause from deaths where game_id = $1 and phase = $2 and player_id = $3 and cause = 'slayer_shot'`,
      [gameId, phase, shot.target_id]);
    if (shot.result === 'slayer_hit' && death) await revertDeath(tx, gameId, phase, death);
    await tx.query('delete from day_abilities where id = $1', [shot.id]);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'slayer_shot_undone', payload: { abilityId } });
    return { ring: everyone(game, seats) };
  });
}

/**
 * Which deaths undoDeath takes back, as SQL over a `deaths` row `d` in the current phase. A Demon
 * kill counts only when it was saved by day (marked late by the Storyteller): a kill made during
 * the night is undone in the kill box. A death by an ability counts when no night step saved it
 * (the Tinker's own); one a step saved goes with that step. A death the Storyteller has overridden,
 * or made by override at night (dead since dusk, so to speak), is changed by another override.
 */
export const UNDOABLE_DEATH_SQL = `(${DEATH_STANDS_SQL} and not (d.step_action_id is null and exists (
    select 1 from night_prompts np join seats ns on ns.id = np.seat_id where np.game_id = d.game_id and np.phase = d.phase
      and np.kind = 'dusk' and not np.alive_at_dusk and ns.player_id = d.player_id)
    and not exists (select 1 from revivals r where r.game_id = d.game_id and r.player_id = d.player_id and r.phase = d.phase)) and (d.cause in ('execution', 'slayer_shot', 'virgin_trigger', 'exile', 'other') or (d.cause = 'demon_kill' and d.phase like 'D%')
  or (d.cause = 'ability' and d.step_action_id is null)
  or (d.cause = 'demon_kill' and d.step_action_id is null and exists (
    select 1 from events e where e.game_id = d.game_id and e.phase = d.phase and e.type = 'storyteller_death'
      and e.payload->>'deathId' = d.id::text))))`;

/** Records a resolved death or an execution outside nominations. The caller holds the game lock. */
export async function recordRuledDeath(
  tx: Db, game: NightGame, phase: string,
  input: { seatId: string; sourceSeatId?: string; cause: 'demon_kill' | 'ability' | 'execution' | 'other' },
): Promise<Rings> {
  const gameId = game.id;
  const seats = await daySeats(tx, gameId, nightNumber(phase));
  const seat = seatOf(seats, input.seatId);
  const source = input.sourceSeatId ? seatOf(seats, input.sourceSeatId) : null;
  if (input.cause === 'execution') {
    if (getCharacter(seat.characterId).team === 'traveller') {
      throw new AppError('BAD_REQUEST', 'Travellers are exiled by the group separately from executions');
    }
    if (phase.startsWith('D') && await executionDoneOn(tx, gameId, phase)) {
      throw new AppError('INVALID_STATE', 'Today’s execution is already recorded');
    }
    const actor = source ?? seat;
    await tx.query(
      `insert into day_abilities (game_id, phase, player_id, character_id, target_id, result)
       values ($1, $2, $3, $4, $5, 'storyteller_execution')`,
      [gameId, phase, actor.playerId, actor.characterId, seat.playerId]);
  } else if (!seat.alive) {
    throw new AppError('BAD_REQUEST', 'That player is already dead');
  }
  let deathId: string | null = null;
  if (seat.alive) {
    await killSeat(tx, gameId, phase, seat, input.cause, source?.playerId ?? null, source?.characterId ?? null);
    const { rows: [death] } = await tx.query<{ id: string }>(
      'select id from deaths where game_id = $1 and phase = $2 and player_id = $3 order by created_at desc, id limit 1',
      [gameId, phase, seat.playerId]);
    deathId = death.id;
  }
  await logEvent(tx, { gameId, phase, actor: 'st', type: 'storyteller_death', payload: { ...input, deathId } });
  return { ring: everyone(game, seats) };
}

export async function undoRuledExecution(tx: Db, game: NightGame, phase: string, seatId: string): Promise<Rings> {
  const gameId = game.id;
  const seats = await daySeats(tx, gameId, nightNumber(phase));
  const seat = seatOf(seats, seatId);
  const params = [gameId, phase, seat.playerId];
  const { rows: rulings } = await tx.query(
    `delete from day_abilities where game_id = $1 and phase = $2 and target_id = $3 and result = 'storyteller_execution' returning id`,
    params);
  if (!rulings.length) throw new AppError('INVALID_STATE', 'There is no Storyteller execution to undo for this seat');
  const { rows: [death] } = await tx.query<DeathRow>(
    `select id, player_id, cause::text as cause from deaths
     where game_id = $1 and phase = $2 and player_id = $3 and cause = 'execution'`, params);
  if (death) await revertDeath(tx, gameId, phase, death);
  await logEvent(tx, { gameId, phase, actor: 'st', type: 'storyteller_execution_undone', payload: { seatId } });
  return { ring: everyone(game, seats) };
}

/**
 * The Storyteller marks a player dead. `demonKill` is for a kill the Storyteller forgot to confirm
 * last night: it is saved under today, as a Demon kill. Nothing protects a player from it, but a
 * first death that only seems to happen (the Zombuul's) does that here too.
 * `abilityOfSeatId`: the player dies of that seat's ability, at any moment (the Tinker, and only
 * the Tinker themself). Being an ability, it is stopped by what stops any other.
 */
export async function markDeath(
  db: Db, gameId: string, seatId: string, opts: { scarletWomanTakesOver?: boolean; demonKill?: boolean; abilityOfSeatId?: string | null } = {},
): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');
    const seats = await daySeats(tx, gameId, nightNumber(game.current_phase));
    const seat = seatOf(seats, seatId);
    if (!seat.alive) throw new AppError('BAD_REQUEST', 'That player is already dead');
    if (opts.scarletWomanTakesOver && !game.current_phase.startsWith('D')) {
      throw new AppError('BAD_REQUEST', 'At night, a Demon death is handled in the kill box');
    }
    if (opts.demonKill && !game.current_phase.startsWith('D')) {
      throw new AppError('BAD_REQUEST', 'At night, a Demon kill goes through the kill box');
    }
    const state = await stateNow(tx, gameId, game.current_phase, seats);
    const ownAbility = opts.abilityOfSeatId != null;
    if (ownAbility) requireOwnDeath(seat, opts.abilityOfSeatId!, state);
    // Credited to the Demon only when it is clear who that is: exactly one other living Demon.
    const demons = seats.filter(s => s.alive && s.seatId !== seat.seatId && getCharacter(s.characterId).team === 'demon');
    const killer = ownAbility ? seat : opts.demonKill && demons.length === 1 ? demons[0] : null;
    const cause = ownAbility ? 'ability' : opts.demonKill ? 'demon_kill' : 'other';
    await killSeat(tx, gameId, game.current_phase, seat, cause, killer?.playerId ?? null, killer?.characterId ?? null, state);
    if (game.current_phase.startsWith('D')) {
      await scarletWomanTakeover(tx, gameId, game.current_phase, seats, seat, opts.scarletWomanTakesOver ?? false, game.script_id);
    }
    if (game.current_phase.startsWith('N')) await syncRevivedPrompts(tx, gameId, game.current_phase);
    await logEvent(tx, { gameId, phase: game.current_phase, actor: 'st', type: 'death', payload: { seatId, ...(opts.demonKill ? { demonKill: true } : {}), ...(ownAbility ? { byAbility: true } : {}) } });
    return { ring: everyone(game, seats) };
  });
}

/**
 * Refuses a death by a player's own ability (the Tinker's) unless it is theirs, works now, and nothing stops it.
 * At night "now" is the night with every step confirmed so far, to its end. The death is not a step,
 * so a protection confirmed after it does not mark it out of date: the Storyteller undoes it.
 */
function requireOwnDeath(seat: DaySeatRow, abilityOfSeatId: string, state: NightState): void {
  if (abilityOfSeatId !== seat.seatId || !moduleFor(seat.characterId).diesAnytime) throw new AppError('BAD_REQUEST', 'Their ability cannot kill them');
  if (!isHealthy(seat, state.effects)) throw new AppError('INVALID_STATE', 'They are poisoned or drunk, so their ability does nothing');
  const { lands, blockedBy } = deathOutcome({ seatId: seat.seatId, cause: 'ability', sourceCharacterId: seat.characterId, sourceSeatId: seat.seatId }, state);
  if (lands) return;
  const by = blockedBy && moduleOrNull(blockedBy) ? `The ${getCharacter(blockedBy).name}’s ability keeps` : 'Something keeps';
  throw new AppError('INVALID_STATE', `${by} them alive`);
}

type DeathRow = { id: string; player_id: string; cause: string };

async function virginDeath(tx: Db, gameId: string, phase: string, nominatorPlayerId: string): Promise<boolean> {
  const { rows } = await tx.query(
    `select 1 from deaths where game_id = $1 and phase = $2 and player_id = $3 and cause = 'virgin_trigger'`, [gameId, phase, nominatorPlayerId]);
  return rows.length > 0;
}

/** Execution events identify exactly which rows their transaction made, including on a survival. */
async function revertExecutionRecords(tx: Db, gameId: string, phase: string, nominationId: string, nomineeAlive: boolean): Promise<void> {
  const noms = await nominationsOn(tx, gameId, phase);
  const nomination = noms.find(n => n.id === nominationId);
  if (nomination && !nomination.additional_execution && noms.some(n => n.additional_execution)) {
    throw new AppError('INVALID_STATE', 'Undo and remove the Butcher’s additional nomination first');
  }
  const { rows: [event] } = await tx.query<{ payload: ExecutionRecords }>(
    `select payload from events where game_id = $1 and phase = $2 and type = 'execution' and payload->>'nominationId' = $3
     order by id desc limit 1`, [gameId, phase, nominationId]);
  const saved = event?.payload;
  if (saved?.onlySeems && !nomineeAlive) throw new AppError('INVALID_STATE', 'Undo their later death first');
  if (saved?.effectIds?.length) await tx.query(
    'delete from status_effects where game_id = $1 and phase = $2 and id = any($3::uuid[])', [gameId, phase, saved.effectIds]);
  if (saved?.survivalId) await tx.query(
    'delete from day_abilities where game_id = $1 and phase = $2 and id = $3', [gameId, phase, saved.survivalId]);
  if (nomination?.judgment) await forgetJudgment(tx, gameId, phase, nominationId);
  await tx.query('update nominations set executed = false, executed_player_id = null, judgment = null where id = $1', [nominationId]);
  await recomputeBlock(tx, gameId, phase);
}

async function forgetJudgment(tx: Db, gameId: string, phase: string, nominationId: string): Promise<void> {
  await tx.query(
    "delete from traveller_ability_actions where game_id = $1 and phase = $2 and ability = 'judge' and detail->>'nominationId' = $3",
    [gameId, phase, nominationId]);
}

/** Undoes an execution from its nomination: works even when the nominee was already dead. */
export async function undoExecution(db: Db, gameId: string, nominationId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seats } = await lockDay(tx, gameId);
    const n = await nominationToday(tx, gameId, phase, nominationId);
    if (!n.executed) throw new AppError('INVALID_STATE', 'That nomination was not executed');
    const { rows: [d] } = await tx.query<DeathRow>(
      `select id, player_id, cause::text as cause from deaths where game_id = $1 and phase = $2 and player_id = $3 and cause = 'execution'`,
      [gameId, phase, n.executed_player_id ?? n.nominee_id]);
    if (d) await revertDeath(tx, gameId, phase, d);
    else await revertExecutionRecords(tx, gameId, phase, n.id, seats.some(s => s.playerId === (n.executed_player_id ?? n.nominee_id) && s.alive));
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'execution_undone', payload: { nominationId } });
    return { ring: everyone(game, seats) };
  });
}

/** Undoes a death from this phase (not a night kill: change that in the kill box). */
export async function undoDeath(db: Db, gameId: string, deathId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');
    const phase = game.current_phase;
    const found: DeathRow[] = isUuid(deathId)
      ? (await tx.query<DeathRow>(
          `select d.id, d.player_id, d.cause::text as cause from deaths d
           where d.id = $1 and d.game_id = $2 and d.phase = $3 and ${UNDOABLE_DEATH_SQL}`,
          [deathId, gameId, phase])).rows
      : [];
    const d = found[0];
    if (!d) throw new AppError('INVALID_STATE', 'Only a death from this phase can be undone here');
    await revertDeath(tx, gameId, phase, d);
    if (phase.startsWith('N')) await syncRevivedPrompts(tx, gameId, phase);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'death_undone', payload: { deathId } });
    const seats = await daySeats(tx, gameId, nightNumber(phase));
    return { ring: everyone(game, seats) };
  });
}

/**
 * Puts a seat back as it was before this death, with everything the death set off. A death that
 * only seemed to happen takes its effects with it; a real one after it has to be undone first.
 */
export async function revertDeath(tx: Db, gameId: string, phase: string, d: DeathRow): Promise<void> {
    const { rows: [seat] } = await tx.query<{ current_character_id: string; is_alive: boolean }>(
      'select current_character_id, is_alive from seats where game_id = $1 and player_id = $2', [gameId, d.player_id]);
    if (d.cause === 'execution') {
      const { rows: [nom] } = await tx.query<{ id: string }>(
        'select id from nominations where game_id = $1 and phase = $2 and coalesce(executed_player_id, nominee_id) = $3 and executed', [gameId, phase, d.player_id]);
      if (nom) await revertExecutionRecords(tx, gameId, phase, nom.id, seat.is_alive);
      else await tx.query(
        `delete from day_abilities where game_id = $1 and phase = $2 and target_id = $3 and result = 'storyteller_execution'`,
        [gameId, phase, d.player_id]);
    } else {
      const byHand = 'game_id = $1 and player_id = $2 and phase = $3 and step_action_id is null';
      const of = [gameId, d.player_id, phase];
      const { rows: [first] } = await tx.query<{ id: string }>(`select id from deaths where ${byHand} order by created_at, id limit 1`, of);
      const { rows: seeming } = first?.id !== d.id ? { rows: [] } : await tx.query(`select 1 from status_effects where ${byHand} and effect = 'appears_dead'`, of);
      if (seeming.length > 0) {
        if (!seat.is_alive) throw new AppError('INVALID_STATE', 'Undo their later death first');
        await tx.query(`delete from status_effects where ${byHand} and effect in ('appears_dead', 'used')`, of);
      }
    }
    await tx.query('delete from deaths where id = $1', [d.id]);
    if (d.cause === 'exile') await tx.query(
      `delete from exiles where game_id = $1 and phase = $2 and traveller_id = $3 and outcome = 'passed'`, [gameId, phase, d.player_id]);
    await settleSeats(tx, gameId, [d.player_id]);
    if (moduleFor(seat.current_character_id).picksWhenDead) await tx.query(
      `delete from day_abilities where game_id = $1 and phase = $2 and player_id = $3 and result = 'moonchild_pick'`, [gameId, phase, d.player_id]);
    if (d.cause === 'slayer_shot' || d.cause === 'virgin_trigger') {
      const abilities = await dayAbilityIds(tx, gameId, d.cause === 'slayer_shot' ? 'dayShot' : 'onNominated');
      await tx.query(
        'delete from day_abilities where game_id = $1 and phase = $2 and character_id = any($3::text[]) and target_id = $4',
        [gameId, phase, abilities, d.player_id]);
    }
    if (getCharacter(seat.current_character_id).team === 'demon') {
      const { rows: changes } = await tx.query<{ id: string; player_id: string; from_character_id: string }>(
        `select id, player_id, from_character_id from role_changes where game_id = $1 and phase = $2 and cause = 'scarlet_woman'`, [gameId, phase]);
      for (const c of changes) {
        // Bringing back the Scarlet Woman herself (the new Imp) leaves her takeover in place:
        // only the death of the Demon she replaced undoes it.
        if (c.player_id === d.player_id) continue;
        await tx.query(
          `update seats set current_character_id = $3, current_alignment = 'evil' where game_id = $1 and player_id = $2`,
          [gameId, c.player_id, c.from_character_id]);
        await tx.query('delete from role_changes where id = $1', [c.id]);
      }
    }
}
