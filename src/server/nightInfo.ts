import type { Db } from '@/server/db';
import { getCharacter } from '@/lib/characters';
import { effectCounts } from '@/lib/characters/abilities/health';
import { buildNightState } from '@/lib/characters/abilities/state';
import type { EffectKind } from '@/lib/characters/abilities/types';
import {
  checkInfo, infoKindFor, renderInfo, resolveRaven, suggestInfo, validDraft,
  type InfoContext, type InfoDraft, type InfoKind, type RavenPreset,
} from '@/lib/rules/info';
import { registers } from '@/lib/rules/infoHelpers';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { buildNightChecklist } from '@/lib/rules/nightChecklist';
import {
  becameDemonToday, executedToday, loadNight, loadSnapshot, lockNightGame, nightNumber, requireNight, type LoadedNight, type Rings, type SnapshotSeat,
} from '@/server/night';

export interface SentInfo {
  infoType: string;
  text: string;
  truth: 'true' | 'false' | 'n_a';
  released: boolean;
  draft: InfoDraft;
  /** The ST counted it as true for a Spy or Recluse registration. */
  counted: boolean;
}

export type SendInput = { draft: InfoDraft; countsAsTrue?: boolean };

const REGISTRATION_NOTE = 'Spy/Recluse registration';

/**
 * Whether this info answers a triggered wake (the Ravenkeeper's, on dying): the answer is the
 * Storyteller's preset, shown the moment the player chooses, not info sent at dawn.
 */
export function answersOnTrigger(kind: InfoKind | null): boolean {
  return kind !== null && getCharacter(kind).wake === 'triggered';
}

/** Everything the info rules need for one receiver tonight, built from the live grimoire. */
export async function loadInfoContext(tx: Db, gameId: string, phase: string, receiverSeatId: string): Promise<InfoContext> {
  return (await loadInfoGrimoire(tx, gameId, phase))(receiverSeatId);
}

/**
 * The grimoire every receiver's info is checked against tonight, read once. Returns the context for
 * one receiver; nothing is read again, so use it only while the grimoire can't change (one request).
 * @param loaded tonight, if the caller has already read it
 */
export async function loadInfoGrimoire(tx: Db, gameId: string, phase: string, loaded?: LoadedNight): Promise<(receiverSeatId: string) => InfoContext> {
  const { rows: seatRows } = await tx.query<{
    id: string; seat_number: number; display_name: string; current_character_id: string; is_alive: boolean;
    drunk_shown_character_id: string | null; player_id: string; current_alignment: 'good' | 'evil' | null;
  }>(
    `select s.id, s.seat_number, p.display_name, s.current_character_id, s.is_alive, s.drunk_shown_character_id, s.player_id,
            s.current_alignment
     from seats s join players p on p.id = s.player_id where s.game_id = $1 order by s.seat_number`,
    [gameId],
  );
  const seatOfPlayer = new Map(seatRows.map(s => [s.player_id, s.id]));

  const { rows: [setup] } = await tx.query<{
    red_herring_player_id: string | null; demon_bluff_1: string | null; demon_bluff_2: string | null; demon_bluff_3: string | null;
  }>('select red_herring_player_id, demon_bluff_1, demon_bluff_2, demon_bluff_3 from game_setup where game_id = $1', [gameId]);

  // Each seat's own choice tonight, under the character they act as.
  const { rows: choices } = await tx.query<{ seat_id: string; target_1_id: string | null; target_2_id: string | null }>(
    `select np.seat_id, a.target_1_id, a.target_2_id
     from night_prompts np
     join seats s on s.id = np.seat_id
     join night_actions a on a.game_id = np.game_id and a.phase = np.phase and a.player_id = s.player_id
                         and a.character_id_used = np.acting_character_id
     where np.game_id = $1 and np.phase = $2 and np.kind = 'dusk'
     order by a.submitted_at`,
    [gameId, phase]);
  const picksOf = new Map<string, string[]>();
  for (const c of choices) {
    if (picksOf.has(c.seat_id)) continue;
    picksOf.set(c.seat_id, [c.target_1_id, c.target_2_id].filter((t): t is string => !!t).map(t => seatOfPlayer.get(t) ?? t));
  }

  const night = nightNumber(phase);
  const { rows: [executed] } = night > 1
    ? await tx.query<{ player_id: string }>(
        `select nominee_id as player_id from nominations where game_id = $1 and phase = $2 and executed
         union all
         select player_id from deaths where game_id = $1 and phase = $2 and cause = 'virgin_trigger'
         limit 1`,
        [gameId, `D${night - 1}`])
    : { rows: [] as { player_id: string }[] };

  const snapshot = loaded ? [] : await loadSnapshot(tx, gameId, phase);
  const tonight = loaded ?? (snapshot.length ? await loadNight(tx, gameId, phase, snapshot) : null);
  // As the night stands so far: the Poisoner's poison is gone once the Poisoner is out of play.
  const effects = tonight ? buildNightState(tonight, tonight.steps.length).effects : [];
  const seatsWith = (kind: EffectKind) => effects.filter(e => e.effect === kind && effectCounts(e, effects)).map(e => e.seatId);

  const seats = seatRows.map(s => ({
    seatId: s.id, seatNumber: s.seat_number, name: s.display_name, characterId: s.current_character_id,
    aliveNow: s.is_alive, drunkShownCharacterId: s.drunk_shown_character_id, alignment: s.current_alignment ?? undefined,
  }));
  const shared = {
    seats,
    redHerringSeatId: setup?.red_herring_player_id ? (seatOfPlayer.get(setup.red_herring_player_id) ?? null) : null,
    executedSeatId: executed ? (seatOfPlayer.get(executed.player_id) ?? null) : null,
    poisonedSeatIds: [...new Set(seatsWith('poisoned'))],
    protectedSeatId: seatsWith('protected')[0] ?? null,
    masterSeatId: seatsWith('master')[0] ?? null,
    bluffs: setup ? [setup.demon_bluff_1, setup.demon_bluff_2, setup.demon_bluff_3].filter((b): b is string => !!b) : [],
  };
  return receiverSeatId => ({
    ...shared,
    receiverSeatId,
    picks: seats.some(s => s.seatId === receiverSeatId) ? (picksOf.get(receiverSeatId) ?? []) : [],
  });
}

/**
 * Writes one info row for a player tonight, replacing their unreleased row of the same type. Info
 * from another player's step (`stepActionId`) and the player's own info never replace each other.
 */
export async function writeInfo(
  tx: Db,
  row: {
    gameId: string; phase: string; playerId: string; infoType: string; text: string; truth: string; note: string | null;
    shownPlayer1: string | null; shownPlayer2: string | null; shownCharacter: string | null; shownNumber: number | null; release: boolean;
    stepActionId?: string;
  },
): Promise<void> {
  await tx.query(
    `delete from info_given where game_id = $1 and phase = $2 and player_id = $3 and info_type = $4 and released_at is null
       and step_action_id is not distinct from $5`,
    [row.gameId, row.phase, row.playerId, row.infoType, row.stepActionId ?? null]);
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, shown_player_1_id, shown_player_2_id, shown_character_id,
                             shown_number, info_text, info_is_true, registered_as_note, released_at, step_action_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, case when $12::boolean then now() end, $13)`,
    [row.gameId, row.phase, row.playerId, row.infoType, row.shownPlayer1, row.shownPlayer2, row.shownCharacter,
      row.shownNumber, row.text, row.truth, row.note, row.release, row.stepActionId ?? null]);
}

/** What an answer shows, as the columns of its info row. */
function shownIn(draft: InfoDraft, snapshot: SnapshotSeat[]) {
  const playerOf = (id: string | undefined) => (id ? (snapshot.find(s => s.seatId === id)?.playerId ?? null) : null);
  const pair = draft.type === 'two_players_one_character';
  return {
    shownPlayer1: pair ? playerOf(draft.playerSeatIds[0]) : draft.type === 'character' ? playerOf(draft.playerSeatId) : null,
    shownPlayer2: pair ? playerOf(draft.playerSeatIds[1]) : null,
    shownCharacter: pair || draft.type === 'character' ? draft.characterId : null,
    shownNumber: draft.type === 'number' ? draft.number : null,
  };
}

/** Info a confirmed step sends other players, held until dawn. `sourceCharacterId` is the step's character. */
export async function writeStepInfo(
  tx: Db, step: { gameId: string; phase: string; stepActionId: string; sourceCharacterId: string }, infoFor: { seatId: string; draft: InfoDraft }[],
): Promise<void> {
  if (infoFor.length === 0) return;
  const { gameId, phase, stepActionId, sourceCharacterId } = step;
  const snapshot = await loadSnapshot(tx, gameId, phase);
  const contextFor = await loadInfoGrimoire(tx, gameId, phase);
  for (const { seatId, draft } of infoFor) {
    const receiver = snapshot.find(s => s.seatId === seatId);
    if (!receiver) throw new AppError('NOT_FOUND', 'Seat not found');
    const ctx = contextFor(seatId);
    await writeInfo(tx, {
      gameId, phase, playerId: receiver.playerId, infoType: draft.type, text: renderInfo(sourceCharacterId, draft, ctx),
      truth: checkInfo(sourceCharacterId, draft, ctx).truth, note: null, ...shownIn(draft, snapshot), release: false, stepActionId,
    });
  }
}

/**
 * Saves one player's answer for tonight (held until dawn), replacing any earlier one. Returns
 * whether it was counted as true for a Spy or Recluse registration.
 */
async function writeAnswer(
  tx: Db,
  a: { gameId: string; phase: string; snapshot: SnapshotSeat[]; seat: SnapshotSeat; kind: InfoKind; draft: InfoDraft; countsAsTrue: boolean; ctx: InfoContext },
): Promise<boolean> {
  const { gameId, phase, snapshot, seat, kind, draft, ctx } = a;
  const check = checkInfo(kind, draft, ctx);
  const counted = a.countsAsTrue && check.involvesRegistration;
  // One answer per player: a Librarian switched from "no Outsiders" to a pair keeps only the pair.
  // (Minion and Demon info are separate messages and stay.)
  await tx.query(
    `delete from info_given where game_id = $1 and phase = $2 and player_id = $3 and released_at is null
       and step_action_id is null and info_type in ('two_players_one_character', 'number', 'character', 'grimoire')`,
    [gameId, phase, seat.playerId]);
  await writeInfo(tx, {
    gameId, phase, playerId: seat.playerId, infoType: draft.type,
    text: renderInfo(kind, draft, ctx),
    truth: counted ? 'true' : check.truth,
    note: counted ? REGISTRATION_NOTE : null,
    ...shownIn(draft, snapshot),
    release: false,
  });
  return counted;
}

/**
 * At dawn, before the recheck and release: every info row the ST didn't answer gets the app's
 * suggestion (the true answer, or the Spy's grimoire). A Fortune Teller who never chose has none,
 * so gets "Nothing new", and so does anyone killed tonight.
 */
export async function autoSendInfoAtDawn(tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[]): Promise<void> {
  const night = nightNumber(phase);
  const { rows: [game] } = await tx.query<{ script_id: string }>('select script_id from games where id = $1', [gameId]);
  const checklist = buildNightChecklist({
    scriptId: game.script_id, night, playerCount: snapshot.length,
    seats: snapshot.map(s => ({ seatId: s.seatId, characterId: s.characterId, drunkShownCharacterId: s.drunkShownCharacterId, aliveAtDusk: s.aliveAtDusk })),
    executedToday: await executedToday(tx, gameId, night),
    becameDemonTodaySeatId: await becameDemonToday(tx, gameId, night),
  });
  const { rows: answered } = await tx.query<{ player_id: string }>(
    `select distinct player_id from info_given where game_id = $1 and phase = $2 and step_action_id is null
       and info_type in ('two_players_one_character', 'number', 'character', 'grimoire')`,
    [gameId, phase]);
  const done = new Set(answered.map(r => r.player_id));
  // Killed tonight: they never woke, so they get nothing.
  for (const playerId of await diedTonight(tx, gameId, phase)) done.add(playerId);
  const contextFor = await loadInfoGrimoire(tx, gameId, phase);
  for (const step of checklist) {
    if (step.kind !== 'character') continue;
    const kind = infoKindFor(step.actingAs);
    const seat = snapshot.find(s => s.seatId === step.seatId);
    if (!kind || answersOnTrigger(kind) || !seat || done.has(seat.playerId)) continue;
    const ctx = contextFor(seat.seatId);
    const draft = suggestInfo(kind, ctx);
    if (!draft) continue;
    await writeAnswer(tx, { gameId, phase, snapshot, seat, kind, draft, countsAsTrue: false, ctx });
    done.add(seat.playerId);
    await logEvent(tx, { gameId, phase, actor: 'system', type: 'info_sent', payload: { seatId: seat.seatId, draft, auto: true } });
  }
}

/** The players who died during this night, by any cause (the Demon's kill or the ST's own "Mark dead"). */
async function diedTonight(tx: Db, gameId: string, phase: string): Promise<Set<string>> {
  const { rows } = await tx.query<{ player_id: string }>('select player_id from deaths where game_id = $1 and phase = $2', [gameId, phase]);
  return new Set(rows.map(r => r.player_id));
}

/**
 * At dawn, before anything is released: a player who died tonight gets no info, even if the ST
 * saved an answer for them (before the kill was confirmed, say). They still chose on their phone
 * like everyone else, so nothing gave the death away; they just learn nothing. The Ravenkeeper is
 * the exception: dying is what gives them their answer.
 */
export async function dropInfoForTheDeadAtDawn(tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[]): Promise<void> {
  const dead = await diedTonight(tx, gameId, phase);
  for (const seat of snapshot) {
    if (!dead.has(seat.playerId) || answersOnTrigger(infoKindFor(seat.actingAs))) continue;
    const { rows } = await tx.query(
      `delete from info_given where game_id = $1 and phase = $2 and player_id = $3 and released_at is null
         and info_type in ('two_players_one_character', 'number', 'character', 'grimoire') returning id`,
      [gameId, phase, seat.playerId]);
    if (rows.length) await logEvent(tx, { gameId, phase, actor: 'system', type: 'info_dropped', payload: { seatId: seat.seatId, reason: 'died_tonight' } });
  }
}

/** The ST saves a player's answer for tonight. It reaches the phone at dawn. */
export async function sendInfo(db: Db, gameId: string, seatId: string, input: SendInput): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const snapshot = await loadSnapshot(tx, gameId, phase);
    const seat = snapshot.find(s => s.seatId === seatId);
    if (!seat) throw new AppError(snapshot.length ? 'NOT_FOUND' : 'INVALID_STATE', snapshot.length ? 'Seat not found' : 'Send the night prompts (Dusk) first');
    const kind = infoKindFor(seat.actingAs);
    if (!kind || answersOnTrigger(kind)) throw new AppError('INVALID_STATE', 'This player gets no info from you tonight');
    if (!(await wakesTonight(tx, gameId, phase, snapshot, seatId))) throw new AppError('INVALID_STATE', 'This player does not wake tonight');
    if ((await diedTonight(tx, gameId, phase)).has(seat.playerId)) throw new AppError('INVALID_STATE', 'This player died tonight, so they get no info.');

    const ctx = await loadInfoContext(tx, gameId, phase, seatId);
    const draft = input.draft;
    if (!draft || typeof draft !== 'object' || !validDraft(kind, draft, ctx)) throw new AppError('BAD_REQUEST', 'That info does not fit this character');
    const counted = await writeAnswer(tx, { gameId, phase, snapshot, seat, kind, draft, countsAsTrue: !!input.countsAsTrue, ctx });
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'info_sent', payload: { seatId, draft, countsAsTrue: counted } });
    return { ring: [game.st_channel_key] };
  });
}

/**
 * Games of 7 or more, at Start: each Minion learns their Demon (and fellow Minions), the Demon its
 * Minions and bluffs. Released with the role, so it shows on the role card itself.
 */
export async function writeTeamInfoAtStart(tx: Db, gameId: string): Promise<void> {
  const { rows: seats } = await tx.query<{ id: string; player_id: string; current_character_id: string }>(
    'select id, player_id, current_character_id from seats where game_id = $1', [gameId]);
  if (seats.length < 7) return;
  const contextFor = await loadInfoGrimoire(tx, gameId, 'N1');
  const demon = seats.find(s => getCharacter(s.current_character_id).team === 'demon');
  for (const s of seats) {
    const team = getCharacter(s.current_character_id).team;
    if (team !== 'minion' && team !== 'demon') continue;
    const step = team === 'minion' ? 'minion_info' : 'demon_info';
    await writeInfo(tx, {
      gameId, phase: 'N1', playerId: s.player_id, infoType: step, text: renderInfo(step, { type: step }, contextFor(s.id)), truth: 'n_a',
      note: null, shownPlayer1: step === 'minion_info' ? (demon?.player_id ?? null) : null, shownPlayer2: null, shownCharacter: null,
      shownNumber: null, release: true,
    });
  }
}

/** Night 1 in games of 7 or more: Minions learn their Demon; the Demon learns its Minions and bluffs. */
export async function sendTeamInfo(db: Db, gameId: string, step: 'minion_info' | 'demon_info'): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const snapshot = await loadSnapshot(tx, gameId, phase);
    if (phase !== 'N1' || snapshot.length < 7) throw new AppError('INVALID_STATE', 'Minion and Demon info is only for the first night with 7 or more players');
    const { rows: done } = await tx.query(
      'select 1 from info_given where game_id = $1 and phase = $2 and info_type = $3 limit 1', [gameId, phase, step]);
    if (done.length) throw new AppError('INVALID_STATE', 'Already shown on their role cards');
    const team = step === 'minion_info' ? 'minion' : 'demon';
    const receivers = snapshot.filter(s => s.aliveAtDusk && getCharacter(s.characterId).team === team);
    const demon = snapshot.find(s => getCharacter(s.characterId).team === 'demon');
    const contextFor = await loadInfoGrimoire(tx, gameId, phase);
    for (const r of receivers) {
      const ctx = contextFor(r.seatId);
      await writeInfo(tx, {
        gameId, phase, playerId: r.playerId, infoType: step, text: renderInfo(step, { type: step }, ctx), truth: 'n_a', note: null,
        shownPlayer1: step === 'minion_info' ? (demon?.playerId ?? null) : null, shownPlayer2: null, shownCharacter: null, shownNumber: null,
        release: false,
      });
    }
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'info_sent', payload: { step } });
    return { ring: [game.st_channel_key] };
  });
}

/** Whether this seat has a row on tonight's checklist (a Washerwoman on night 3 doesn't). */
async function wakesTonight(tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[], seatId: string): Promise<boolean> {
  const night = nightNumber(phase);
  const { rows: [game] } = await tx.query<{ script_id: string }>('select script_id from games where id = $1', [gameId]);
  const rows = buildNightChecklist({
    scriptId: game.script_id, night, playerCount: snapshot.length,
    seats: snapshot.map(s => ({ seatId: s.seatId, characterId: s.characterId, drunkShownCharacterId: s.drunkShownCharacterId, aliveAtDusk: s.aliveAtDusk })),
    executedToday: await executedToday(tx, gameId, night),
    becameDemonTodaySeatId: await becameDemonToday(tx, gameId, night),
  });
  return rows.some(r => r.kind === 'character' && r.seatId === seatId);
}

/**
 * At dawn, before release: checks each unreleased answer again against the final grimoire (the
 * kill may have changed after it was sent). The text is the ST's and stays; only the truth moves.
 * An answer the ST counted as true for a Spy or Recluse is left alone.
 */
export async function recheckInfoAtDawn(tx: Db, gameId: string, phase: string): Promise<void> {
  const { rows } = await tx.query<{
    id: string; info_type: string; seat_id: string; acting: string | null; p1: string | null; p2: string | null;
    shown_character_id: string | null; shown_number: number | null; truth: string;
  }>(
    `select i.id, i.info_type, s.id as seat_id, np.acting_character_id as acting, s1.id as p1, s2.id as p2,
            i.shown_character_id, i.shown_number, i.info_is_true::text as truth
     from info_given i
     join seats s on s.game_id = i.game_id and s.player_id = i.player_id
     left join night_prompts np on np.seat_id = s.id and np.phase = i.phase and np.kind = 'dusk'
     left join seats s1 on s1.game_id = i.game_id and s1.player_id = i.shown_player_1_id
     left join seats s2 on s2.game_id = i.game_id and s2.player_id = i.shown_player_2_id
     where i.game_id = $1 and i.phase = $2 and i.released_at is null and i.registered_as_note is null
       and i.step_action_id is null
       and i.info_type in ('two_players_one_character', 'number', 'character')`,
    [gameId, phase]);
  const contextFor = rows.length ? await loadInfoGrimoire(tx, gameId, phase) : null;
  for (const r of rows) {
    const kind = r.acting ? infoKindFor(r.acting) : null;
    if (!kind) continue;
    const draft: InfoDraft = r.info_type === 'two_players_one_character'
      ? { type: 'two_players_one_character', playerSeatIds: [r.p1 ?? '', r.p2 ?? ''], characterId: r.shown_character_id ?? '' }
      : r.info_type === 'number'
        ? { type: 'number', number: r.shown_number ?? 0 }
        : { type: 'character', characterId: r.shown_character_id ?? '', ...(r.p1 ? { playerSeatId: r.p1 } : {}) };
    const check = checkInfo(kind, draft, contextFor!(r.seat_id));
    // A Spy or Recluse in the answer is the ST's call ("counts as true"); don't overrule it here.
    if (check.involvesRegistration || check.truth === r.truth) continue;
    await tx.query('update info_given set info_is_true = $2 where id = $1', [r.id, check.truth]);
    await logEvent(tx, { gameId, phase, actor: 'system', type: 'info_truth_rechecked', payload: { infoId: r.id, seatId: r.seat_id, from: r.truth, to: check.truth } });
  }
}

const HIDDEN_TYPES = `('role', 'role_reminder', 'nothing')`;

interface ShownRow { info_type: string; p1: string | null; p2: string | null; shown_character_id: string | null; shown_number: number | null }

/** The answer an info row holds (`shownIn` the other way round). */
function draftOf(r: ShownRow): InfoDraft {
  if (r.info_type === 'two_players_one_character') return { type: r.info_type, playerSeatIds: [r.p1 ?? '', r.p2 ?? ''], characterId: r.shown_character_id ?? '' };
  if (r.info_type === 'number') return { type: 'number', number: r.shown_number ?? 0 };
  if (r.info_type === 'character') return { type: 'character', characterId: r.shown_character_id ?? '', ...(r.p1 ? { playerSeatId: r.p1 } : {}) };
  return { type: r.info_type as 'minion_info' | 'demon_info' | 'grimoire' };
}

/** Info that confirmed steps send other players tonight, with the step each came from. */
export async function stepInfoFor(tx: Db, gameId: string, phase: string): Promise<{ stepActionId: string; seatId: string; draft: InfoDraft }[]> {
  const { rows } = await tx.query<ShownRow & { step_action_id: string; seat_id: string }>(
    `select i.step_action_id, s.id as seat_id, i.info_type::text as info_type, s1.id as p1, s2.id as p2, i.shown_character_id, i.shown_number
     from info_given i
     join seats s on s.game_id = i.game_id and s.player_id = i.player_id
     left join seats s1 on s1.game_id = i.game_id and s1.player_id = i.shown_player_1_id
     left join seats s2 on s2.game_id = i.game_id and s2.player_id = i.shown_player_2_id
     where i.game_id = $1 and i.phase = $2 and i.step_action_id is not null
     order by i.sent_at`,
    [gameId, phase]);
  return rows.map(r => ({ stepActionId: r.step_action_id, seatId: r.seat_id, draft: draftOf(r) }));
}

/** Each player's own info this phase, by seat id (for the Storyteller's checklist). */
export async function sentInfoFor(db: Db, gameId: string, phase: string): Promise<Map<string, SentInfo[]>> {
  const { rows } = await db.query<ShownRow & {
    seat_id: string; info_text: string; info_is_true: 'true' | 'false' | 'n_a'; released: boolean; counted: boolean;
  }>(
    `select s.id as seat_id, i.info_type, i.info_text, i.info_is_true, i.released_at is not null as released,
            i.registered_as_note is not null as counted, s1.id as p1, s2.id as p2, i.shown_character_id, i.shown_number
     from info_given i
     join seats s on s.game_id = i.game_id and s.player_id = i.player_id
     left join seats s1 on s1.game_id = i.game_id and s1.player_id = i.shown_player_1_id
     left join seats s2 on s2.game_id = i.game_id and s2.player_id = i.shown_player_2_id
     where i.game_id = $1 and i.phase = $2 and i.info_type not in ${HIDDEN_TYPES} and i.step_action_id is null
     order by i.sent_at`,
    [gameId, phase],
  );
  const out = new Map<string, SentInfo[]>();
  for (const r of rows) {
    const list = out.get(r.seat_id) ?? [];
    list.push({ infoType: r.info_type, text: r.info_text, truth: r.info_is_true, released: r.released, draft: draftOf(r), counted: r.counted });
    out.set(r.seat_id, list);
  }
  return out;
}

export type { InfoKind, RavenPreset };

/**
 * The ST's preset answer for the Ravenkeeper, set before they pick (design §9). The answer is
 * shown the moment they submit, so it must be ready in advance.
 */
export async function setRavenPreset(db: Db, gameId: string, seatId: string, preset: RavenPreset): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const snapshot = await loadSnapshot(tx, gameId, phase);
    const seat = snapshot.find(s => s.seatId === seatId);
    if (!seat || !answersOnTrigger(infoKindFor(seat.actingAs))) throw new AppError('INVALID_STATE', 'Only the Ravenkeeper has a preset');
    const known = (id: unknown) => {
      if (typeof id !== 'string') return false;
      try { getCharacter(id); return true; } catch { return false; }
    };
    const okDefault = preset?.default === 'correct' || known(preset?.default);
    const entries = preset?.bySeat && typeof preset.bySeat === 'object' ? Object.entries(preset.bySeat) : null;
    if (!okDefault || !entries || entries.some(([k, v]) => !snapshot.some(s => s.seatId === k) || !known(v))) {
      throw new AppError('BAD_REQUEST', 'That preset names an unknown player or character');
    }
    const { rows } = await tx.query(
      `select 1 from night_prompts where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'triggered' and submitted_at is not null`,
      [gameId, phase, seatId]);
    if (rows.length) throw new AppError('INVALID_STATE', 'The Ravenkeeper has already chosen');
    await tx.query(
      `update night_prompts set preset = $4 where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'dusk'`,
      [gameId, phase, seatId, JSON.stringify({ default: preset.default, bySeat: Object.fromEntries(entries) })]);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'raven_preset_set', payload: { seatId, preset } });
    return { ring: [game.st_channel_key] };
  });
}

/**
 * Called inside the Ravenkeeper's submission: their answer, shown on their dawn card.
 * @param kind the info kind they act as (see answersOnTrigger)
 */
export async function answerRavenkeeper(
  tx: Db, gameId: string, phase: string, seatId: string, playerId: string, pickSeatId: string, kind: InfoKind,
): Promise<void> {
  const { rows: [dusk] } = await tx.query<{ preset: RavenPreset | null }>(
    `select preset from night_prompts where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'dusk'`, [gameId, phase, seatId]);
  const ctx = await loadInfoContext(tx, gameId, phase, seatId);
  const shown = resolveRaven(dusk?.preset ?? null, pickSeatId, ctx.seats);
  const draft: InfoDraft = { type: 'character', characterId: shown, playerSeatId: pickSeatId };
  const check = checkInfo(kind, draft, ctx);
  const pick = ctx.seats.find(s => s.seatId === pickSeatId);
  const registered = !!pick && registers(pick) && shown !== pick.characterId;
  const { rows: [p] } = await tx.query<{ player_id: string }>('select player_id from seats where id = $1', [pickSeatId]);
  await writeInfo(tx, {
    gameId, phase, playerId, infoType: 'character', text: renderInfo(kind, draft, ctx), truth: check.truth,
    note: registered ? REGISTRATION_NOTE : null, shownPlayer1: p?.player_id ?? null, shownPlayer2: null,
    shownCharacter: shown, shownNumber: null, release: false,
  });
}
