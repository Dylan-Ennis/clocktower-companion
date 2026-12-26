import type { Db } from '@/server/db';
import { getCharacter } from '@/lib/characters';
import { effectCounts, isHealthy } from '@/lib/characters/abilities/health';
import { countsLaterWake } from '@/lib/characters/abilities/jinxes';
import { buildNightState } from '@/lib/characters/abilities/state';
import type { EffectKind } from '@/lib/characters/abilities/types';
import {
  checkInfo, infoHasEffects, infoKindFor, infoSentEffects, renderInfo, resolveRaven, startInfoKindFor, suggestInfo, validDraft,
  type InfoContext, type InfoDraft, type InfoKind, type RavenPreset,
} from '@/lib/rules/info';
import { TEAM_INFO_MIN_PLAYERS, wokenSeats } from '@/lib/rules/infoHelpers';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { writeEffect } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import {
  draftOf, loadNight, loadSnapshot, lockNightGame, nightNumber, OWN_NIGHT_INFO_SQL, requireNight, SHOWN_LISTS_SQL,
  type LoadedNight, type Rings, type ShownRow, type SnapshotSeat,
} from '@/server/nightLoad';

export interface SentInfo {
  infoType: string;
  text: string;
  truth: 'true' | 'false' | 'n_a';
  repeat?: boolean;
  released: boolean;
  draft: InfoDraft;
  /** The ST counted it as true for a Spy or Recluse registration. */
  counted: boolean;
  /** This answer is starting information from a specific confirmed revival. */
  revivalActionId?: string;
}

export type SendInput = { draft: InfoDraft; countsAsTrue?: boolean; repeat?: boolean };

const REGISTRATION_NOTE = 'Spy/Recluse registration';

/**
 * Whether this info answers a triggered wake (the Ravenkeeper's, on dying): the answer is the
 * Storyteller's preset, shown the moment the player chooses, not info sent at dawn.
 */
export function answersOnTrigger(kind: InfoKind | null): boolean {
  return kind !== null && getCharacter(kind).wake === 'triggered';
}

/** The revival that restored this seat's starting information before its place in the checklist. */
export function startingInfoRevival(night: LoadedNight, seatId: string): string | null {
  const turn = night.steps.findIndex(s => s.seatId === seatId && moduleOrNull(s.actingAs)?.info?.repeatOnRevival);
  if (turn < 0) return null;
  return night.steps.slice(0, turn).findLast(s => s.confirmed?.revivals.some(r => r.seatId === seatId))?.action?.id ?? null;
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
export async function loadInfoGrimoire(tx: Db, gameId: string, phase: string, loaded?: LoadedNight): Promise<(receiverSeatId: string, repeat?: boolean) => InfoContext> {
  const { rows: seatRows } = await tx.query<{
    id: string; seat_number: number; display_name: string; current_character_id: string; is_alive: boolean;
    drunk_shown_character_id: string | null; player_id: string; current_alignment: 'good' | 'evil' | null;
  }>(
    `select s.id, s.seat_number, p.display_name, s.current_character_id, s.is_alive, s.drunk_shown_character_id, s.player_id,
            s.current_alignment
     from seats s join players p on p.id = s.player_id
     where s.game_id = $1 and s.traveller_departed_at is null order by s.seat_number`,
    [gameId],
  );
  const seatOfPlayer = new Map(seatRows.map(s => [s.player_id, s.id]));

  const { rows: [setup] } = await tx.query<{
    red_herring_player_id: string | null; demon_bluff_1: string | null; demon_bluff_2: string | null; demon_bluff_3: string | null;
  }>('select red_herring_player_id, demon_bluff_1, demon_bluff_2, demon_bluff_3 from game_setup where game_id = $1', [gameId]);

  // Each seat's own choice tonight, under the character they act as.
  const { rows: choices } = await tx.query<{ seat_id: string; target_1_id: string | null; target_2_id: string | null; target_3_id: string | null; ability_repeat: boolean }>(
    `select np.seat_id, a.target_1_id, a.target_2_id, a.target_3_id, a.repeat_phase is not null as ability_repeat
     from night_prompts np
     join seats s on s.id = np.seat_id
     join night_actions a on a.game_id = np.game_id and (a.phase = np.phase or a.repeat_phase = np.phase or a.after_swap_phase = np.phase)
                         and a.player_id = s.player_id
                         and a.character_id_used = np.acting_character_id
     where np.game_id = $1 and np.phase = $2 and np.kind in ('dusk', 'after_swap')
     order by np.kind = 'after_swap' desc, a.submitted_at`,
    [gameId, phase]);
  const picksOf = new Map<string, string[]>();
  const repeatPicks = new Map<string, string[]>();
  for (const c of choices) {
    const picks = c.ability_repeat ? repeatPicks : picksOf;
    if (picks.has(c.seat_id)) continue;
    picks.set(c.seat_id, [c.target_1_id, c.target_2_id, c.target_3_id].filter((t): t is string => !!t).map(t => seatOfPlayer.get(t) ?? t));
  }

  const night = nightNumber(phase);
  const { rows: [executed] } = night > 1
    ? await tx.query<{ player_id: string }>(
        `select player_id from deaths where game_id = $1 and phase = $2 and cause in ('execution', 'virgin_trigger')
         order by created_at, id limit 1`,
        [gameId, `D${night - 1}`])
    : { rows: [] as { player_id: string }[] };

  const snapshot = loaded ? [] : await loadSnapshot(tx, gameId, phase);
  const tonight = loaded ?? (snapshot.length ? await loadNight(tx, gameId, phase, snapshot) : null);
  const nightSeats = new Map(tonight?.seats.map(seat => [seat.seatId, seat]));
  // As the night stands so far: the Poisoner's poison is gone once the Poisoner is out of play.
  const effects = tonight ? buildNightState(tonight, tonight.steps.length).effects : [];
  const { rows: prompts } = await tx.query<{ seat_id: string; kind: string; record_as: string }>(
    `select seat_id, kind::text as kind, record_as::text as record_as from night_prompts where game_id = $1 and phase = $2`, [gameId, phase]);
  const triggeredSeats = new Set(prompts.filter(p => p.kind === 'triggered').map(p => p.seat_id));
  /** Seats the phone asked for a real choice tonight (a step the Storyteller runs alone makes an action row, but is no prompt). */
  const realPromptSeats = new Set(prompts.filter(p => p.kind === 'dusk' && p.record_as === 'night_action').map(p => p.seat_id));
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
    night,
    seed: `${gameId}:${phase}`,
    effects,
  };
  const contextFor = (receiverSeatId: string, repeat = false): InfoContext => ({
    ...shared,
    receiverSeatId,
    picks: (repeat ? repeatPicks : picksOf).get(receiverSeatId) ?? [],
    wokeTonightSeatIds: [],
    startsKnowingAgain: !!nightSeats.get(receiverSeatId)?.gainedTonight || !!nightSeats.get(receiverSeatId)?.regainedAbility
      || (tonight !== null && startingInfoRevival(tonight, receiverSeatId) !== null),
  });
  const exorcised = seatsWith('exorcised');
  /**
   * Who woke before this receiver's step: a real prompt (answered or not) or info of their own
   * tonight, and alive just before their step (or one who acts when dead), or a triggered prompt.
   * A jinx may also let the receiver count a wake later on the checklist.
   */
  const wokeBefore = (receiverSeatId: string): string[] => {
    if (!tonight) return [];
    const at = tonight.steps.findIndex(s => s.seatId === receiverSeatId);
    const upTo = at < 0 ? tonight.steps.length : at;
    const receiver = tonight.steps[at]?.actingAs;
    return wokenSeats(tonight.steps.flatMap((s, i) => {
      if (s.seatId === '') return [];
      const laterWake = i >= upTo && countsLaterWake(receiver, s.actingAs);
      if (i >= upTo && !laterWake) return [];
      if (triggeredSeats.has(s.seatId)) return [{ seatId: s.seatId, woke: true }];
      // Info told at Start belongs to who they really are (the Lunatic acts as a Demon).
      const kind = infoKindFor(s.actingAs) ?? startInfoKindFor(tonight.seats.find(x => x.seatId === s.seatId)?.characterId ?? s.actingAs);
      const ownInfo = !!kind && !answersOnTrigger(kind)
        && suggestInfo(kind, contextFor(s.seatId)) !== null;
      const awake = !!moduleOrNull(s.actingAs)?.actsWhenDead || buildNightState(tonight, i).seats.some(x => x.seatId === s.seatId && x.alive);
      return [{ seatId: s.seatId, woke: (realPromptSeats.has(s.seatId) || ownInfo || laterWake) && awake }];
    }), exorcised);
  };
  return (receiverSeatId, repeat) => ({
    ...contextFor(receiverSeatId, repeat),
    wokeTonightSeatIds: wokeBefore(receiverSeatId),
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
    /** The whole lists, for the info types that have them. */
    shownPlayerIds?: string[] | null; shownCharacterIds?: string[] | null;
    stepActionId?: string;
    repeat?: boolean;
  },
): Promise<void> {
  await tx.query(
    `delete from info_given where game_id = $1 and phase = $2 and player_id = $3 and info_type = $4 and released_at is null
       and step_action_id is not distinct from $5 and ability_repeat = $6`,
    [row.gameId, row.phase, row.playerId, row.infoType, row.stepActionId ?? null, !!row.repeat]);
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, shown_player_1_id, shown_player_2_id, shown_character_id,
                             shown_number, info_text, info_is_true, registered_as_note, released_at, step_action_id,
                             shown_player_ids, shown_character_ids, ability_repeat)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, case when $12::boolean then now() end, $13, $14::uuid[], $15::text[], $16)`,
    [row.gameId, row.phase, row.playerId, row.infoType, row.shownPlayer1, row.shownPlayer2, row.shownCharacter,
      row.shownNumber, row.text, row.truth, row.note, row.release, row.stepActionId ?? null,
      row.shownPlayerIds ?? null, row.shownCharacterIds ?? null, !!row.repeat]);
}

/** The answers a player's own character gives (one at a time); team info and role cards are separate. */
const OWN_TYPES = `'two_players_one_character', 'number', 'character', 'characters', 'grimoire'`;

/**
 * What an answer shows, as the columns of its info row. The first two players and the first
 * character go in the single columns. Full lists and a poisoned Spy's substitutions use the arrays.
 */
function shownIn(draft: InfoDraft, snapshot: Pick<SnapshotSeat, 'seatId' | 'playerId'>[]) {
  const playerOf = (id: string | undefined) => (id ? (snapshot.find(s => s.seatId === id)?.playerId ?? null) : null);
  const players = draft.type === 'two_players_one_character' || draft.type === 'players' ? draft.playerSeatIds : draft.type === 'character' ? [draft.playerSeatId] : [];
  return {
    shownPlayer1: playerOf(players[0]),
    shownPlayer2: playerOf(players[1]),
    shownCharacter: draft.type === 'characters' ? (draft.characterIds[0] ?? null)
      : draft.type === 'two_players_one_character' || draft.type === 'character' ? draft.characterId
        : draft.type === 'players' ? (draft.characterId ?? null) : null,
    shownNumber: draft.type === 'number' ? draft.number : null,
    ...listsIn(draft, snapshot),
  };
}

/** The whole lists of an answer that has them, with the players as player ids. */
function listsIn(draft: InfoDraft, snapshot: Pick<SnapshotSeat, 'seatId' | 'playerId'>[]): { shownPlayerIds: string[] | null; shownCharacterIds: string[] | null } {
  const playersOf = (seatIds: string[]) => seatIds.flatMap(id => snapshot.find(s => s.seatId === id)?.playerId ?? []);
  if (draft.type === 'characters') return { shownPlayerIds: null, shownCharacterIds: draft.characterIds };
  if (draft.type === 'players') return { shownPlayerIds: playersOf(draft.playerSeatIds), shownCharacterIds: null };
  if (draft.type === 'grimoire' && draft.playerSeatIds && draft.characterIds) {
    return { shownPlayerIds: playersOf(draft.playerSeatIds), shownCharacterIds: draft.characterIds };
  }
  if (draft.type === 'demon_info' && draft.minionSeatIds && draft.bluffIds) return { shownPlayerIds: playersOf(draft.minionSeatIds), shownCharacterIds: draft.bluffIds };
  return { shownPlayerIds: null, shownCharacterIds: null };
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
      gameId, phase, playerId: receiver.playerId, infoType: draft.type,
      text: moduleOrNull(sourceCharacterId)?.stepInfoText?.(draft, ctx) ?? renderInfo(sourceCharacterId, draft, ctx),
      truth: checkInfo(sourceCharacterId, draft, ctx).truth, note: null, ...shownIn(draft, snapshot), release: false, stepActionId,
    });
  }
}

/** What the question of a Demon who waits for this player says above it: whom they chose (null: they have not). */
export function choiceLine(characterId: string, snapshot: Pick<SnapshotSeat, 'seatId' | 'displayName'>[], targetSeatIds: string[] | null): string {
  const names = (targetSeatIds ?? []).map(id => snapshot.find(s => s.seatId === id)?.displayName ?? '?').join(', ');
  return `The ${getCharacter(characterId).name} ${targetSeatIds === null ? 'has not chosen' : `chose ${names || 'nobody'}`}`;
}

export interface UntoldChoice {
  /** Who chose (the Lunatic), in which night action, and whom. */
  bySeatId: string; stepActionId: string; targetSeatIds: string[];
  /** The Demon who does not know it yet, and whether the question it got named an earlier choice. */
  toSeatId: string; again: boolean;
}

/**
 * Choices the Demon is to know of (`demonWaitsForMe`: the Lunatic's) and has not read as they now
 * are: it was asked nothing tonight, or the question it answered still says something else. It
 * learns them at dawn. Being exorcised or drunk is no bar: this is not its own ability. Nothing is
 * told by a player, or to a Demon, dead by that player's place in the night.
 */
export async function untoldChoices(tx: Db, gameId: string, phase: string, night: LoadedNight, snapshot: SnapshotSeat[]): Promise<UntoldChoice[]> {
  const realOf = (seatId: string) => snapshot.find(s => s.seatId === seatId)?.characterId;
  const steps = [...night.steps.entries()].filter(([, s]) => s.action && moduleOrNull(realOf(s.seatId) ?? '')?.demonWaitsForMe);
  if (!steps.length) return [];
  const { rows: prompts } = await tx.query<{ seat_id: string; header: string | null; answered: boolean }>(
    `select seat_id, header, submitted_at is not null as answered
     from night_prompts where game_id = $1 and phase = $2 and kind in ('dusk', 'after_swap')
     order by kind = 'after_swap' desc`, [gameId, phase]);
  return steps.flatMap(([index, { seatId, action }]) => {
    const { seats } = buildNightState(night, index);
    if (!seats.find(s => s.seatId === seatId)?.alive) return [];
    const character = realOf(seatId)!;
    const line = choiceLine(character, snapshot, action!.targetSeatIds);
    return seats.filter(s => s.alive && getCharacter(s.characterId).team === 'demon').flatMap(demon => {
      const prompt = prompts.find(p => p.seat_id === demon.seatId);
      const header = prompt?.answered ? prompt.header ?? '' : '';
      if (header === line || header.endsWith(` · ${line}`)) return [];
      const again = header.includes(`The ${getCharacter(character).name} chose `);
      return [{ bySeatId: seatId, stepActionId: action!.id, targetSeatIds: action!.targetSeatIds, toSeatId: demon.seatId, again }];
    });
  });
}

/** At dawn: tells the Demon the choices it has not read. They are the player's own, so no step need be confirmed for it. */
export async function tellChoicesAtDawn(tx: Db, gameId: string, phase: string, night: LoadedNight, snapshot: SnapshotSeat[]): Promise<void> {
  for (const c of await untoldChoices(tx, gameId, phase, night, snapshot)) {
    const draft: InfoDraft = { type: 'players', playerSeatIds: c.targetSeatIds };
    const names = c.targetSeatIds.map(id => snapshot.find(s => s.seatId === id)!.displayName).join(', ') || 'nobody';
    const who = getCharacter(snapshot.find(s => s.seatId === c.bySeatId)!.characterId).name;
    await writeInfo(tx, {
      gameId, phase, playerId: snapshot.find(s => s.seatId === c.toSeatId)!.playerId, infoType: 'players',
      text: c.again ? `The ${who} chose again tonight: ${names}. This replaces the choice you saw before.` : `The ${who} chose ${names} tonight.`,
      truth: 'n_a', note: null, ...shownIn(draft, snapshot), release: false, stepActionId: c.stepActionId,
    });
    await logEvent(tx, { gameId, phase, actor: 'system', type: 'info_sent', payload: { seatId: c.toSeatId, draft, auto: true } });
  }
}

/**
 * Saves one player's answer for tonight (held until dawn), replacing any earlier one. Returns
 * whether it was counted as true for a Spy or Recluse registration.
 */
async function writeAnswer(
  tx: Db,
  a: { gameId: string; phase: string; snapshot: SnapshotSeat[]; seat: SnapshotSeat; kind: InfoKind; draft: InfoDraft; countsAsTrue: boolean;
    ctx: InfoContext; revivalActionId: string | null; repeat?: boolean },
): Promise<boolean> {
  const { gameId, phase, snapshot, seat, kind, draft, ctx, revivalActionId } = a;
  const check = checkInfo(kind, draft, ctx);
  const counted = a.countsAsTrue && check.involvesRegistration;
  if (check.truth === 'false' && !counted && ctx.effects.some(e => e.effect === 'sober' && e.seatId === seat.seatId
      && e.sourceSeatId !== seat.seatId && effectCounts(e, ctx.effects))) {
    throw new AppError('BAD_REQUEST', 'The Barista’s sober player must receive true information');
  }
  // One answer per player: a Librarian switched from "no Outsiders" to a pair keeps only the pair.
  // (Minion and Demon info are separate messages and stay.)
  await tx.query(
    `delete from info_given i where i.game_id = $1 and i.phase = $2 and i.player_id = $3 and i.released_at is null
       and ${OWN_NIGHT_INFO_SQL} and i.info_type in (${OWN_TYPES}) and i.ability_repeat = $4`,
    [gameId, phase, seat.playerId, !!a.repeat]);
  await writeInfo(tx, {
    gameId, phase, playerId: seat.playerId, infoType: draft.type,
    text: renderInfo(kind, draft, ctx),
    truth: counted ? 'true' : check.truth,
    note: counted ? REGISTRATION_NOTE : null,
    ...shownIn(draft, snapshot),
    release: false,
    stepActionId: revivalActionId ?? undefined,
    repeat: a.repeat,
  });
  await syncInfoEffects(tx, a);
  return counted;
}

/**
 * Saves the effects an answer brings with it (the Grandmother's grandchild), in place of the
 * earlier send's. A revived player's reading and its effects are linked to the revival for undo.
 */
async function syncInfoEffects(
  tx: Db, a: { gameId: string; phase: string; snapshot: SnapshotSeat[]; seat: SnapshotSeat; kind: InfoKind; draft: InfoDraft;
    ctx: InfoContext; revivalActionId: string | null },
): Promise<void> {
  if (!infoHasEffects(a.kind)) return;
  await removeInfoEffects(tx, a.gameId, a.phase, a.seat.playerId, a.kind, a.revivalActionId);
  for (const e of infoSentEffects(a.kind, a.draft, a.ctx)) {
    const target = a.snapshot.find(s => s.seatId === e.seatId);
    if (!target) continue;
    await writeEffect(tx, {
      gameId: a.gameId, phase: a.phase, playerId: target.playerId, effect: e.effect, endsPhase: e.endsPhase ?? null,
      sourcePlayerId: a.seat.playerId, sourceCharacterId: e.sourceCharacterId, stepActionId: a.revivalActionId,
    });
  }
}

/** Removes the effects the player's info for this night brought with it. */
async function removeInfoEffects(
  tx: Db, gameId: string, phase: string, playerId: string, kind: InfoKind, revivalActionId: string | null,
): Promise<void> {
  await tx.query(
    `delete from status_effects where game_id = $1 and phase = $2 and source_player_id = $3 and source_character_id = $4
       and step_action_id is not distinct from $5`,
    [gameId, phase, playerId, kind, revivalActionId]);
}

/**
 * At dawn, before the recheck and release: every info row the ST didn't answer gets the app's
 * suggestion (the true answer, or the Spy's grimoire). A Fortune Teller who never chose has none,
 * so gets "Nothing new", and so does anyone killed tonight who stays dead.
 */
export async function autoSendInfoAtDawn(tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[], night: LoadedNight): Promise<void> {
  const { rows: answered } = await tx.query<{ player_id: string; step_action_id: string | null; ability_repeat: boolean }>(
    `select distinct i.player_id, i.step_action_id, i.ability_repeat from info_given i where i.game_id = $1 and i.phase = $2
       and ${OWN_NIGHT_INFO_SQL} and i.info_type in (${OWN_TYPES})`,
    [gameId, phase]);
  const done = await diedWithoutComingBack(tx, gameId, phase);
  const contextFor = await loadInfoGrimoire(tx, gameId, phase, night);
  for (const step of night.checklist) {
    if (step.kind !== 'character') continue;
    const kind = infoKindFor(step.actingAs);
    const seat = snapshot.find(s => s.seatId === step.seatId);
    if (!kind || answersOnTrigger(kind) || !seat || done.has(seat.playerId) || !hasInfoTurn(night, seat)) continue;
    const revivalActionId = startingInfoRevival(night, seat.seatId);
    if (answered.some(r => r.player_id === seat.playerId && r.step_action_id === revivalActionId && r.ability_repeat === !!step.repeat)) continue;
    const ctx = contextFor(seat.seatId, step.repeat);
    const draft = suggestInfo(kind, ctx);
    if (!draft) continue;
    await writeAnswer(tx, { gameId, phase, snapshot, seat, kind, draft, countsAsTrue: false, ctx, revivalActionId, repeat: step.repeat });
    answered.push({ player_id: seat.playerId, step_action_id: revivalActionId, ability_repeat: !!step.repeat });
    await logEvent(tx, { gameId, phase, actor: 'system', type: 'info_sent', payload: { seatId: seat.seatId, draft, auto: true } });
  }
}

/** Discard an answer and its effects when the player no longer gets to use their ability tonight. */
export async function dropOwnNightInfo(tx: Db, gameId: string, phase: string, seat: SnapshotSeat, reason: string): Promise<void> {
  const kind = infoKindFor(seat.actingAs);
  const { rows } = await tx.query<{ step_action_id: string | null }>(
    `delete from info_given where game_id = $1 and phase = $2 and player_id = $3 and released_at is null
       and info_type in (${OWN_TYPES}) returning step_action_id`,
    [gameId, phase, seat.playerId]);
  if (kind) {
    for (const stepId of new Set([null, ...rows.map(r => r.step_action_id)])) {
      await removeInfoEffects(tx, gameId, phase, seat.playerId, kind, stepId);
    }
  }
  if (rows.length) await logEvent(tx, { gameId, phase, actor: 'system', type: 'info_dropped', payload: { seatId: seat.seatId, reason } });
}

/** A death stops tonight's answer unless the player is alive again. */
async function diedWithoutComingBack(tx: Db, gameId: string, phase: string): Promise<Set<string>> {
  const { rows } = await tx.query<{ player_id: string }>(
    `select d.player_id from deaths d join seats s on s.game_id = d.game_id and s.player_id = d.player_id
     where d.game_id = $1 and d.phase = $2 and not (s.is_alive and exists (
       select 1 from revivals r where r.game_id = d.game_id and r.phase = d.phase and r.player_id = d.player_id
     ))`, [gameId, phase]);
  return new Set(rows.map(r => r.player_id));
}

/** The checklist can retain a confirmed step after its revival is undone. Use the state at its turn. */
export function hasInfoTurn(night: LoadedNight, seat: SnapshotSeat): boolean {
  const index = night.steps.findIndex(s => s.seatId === seat.seatId && s.actingAs === seat.actingAs);
  return index >= 0 && (seat.aliveAtDusk || seat.regainedAbility || buildNightState(night, index).seats.some(s => s.seatId === seat.seatId && s.alive));
}

/**
 * At dawn, before anything is released: a player who died tonight and stays dead gets no info, even if the ST
 * saved an answer for them (before the kill was confirmed, say). They still chose on their phone
 * like everyone else, so nothing gave the death away; they just learn nothing. The Ravenkeeper is
 * the exception: dying is what gives them their answer.
 */
export async function dropInfoForTheDeadAtDawn(tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[]): Promise<void> {
  const dead = await diedWithoutComingBack(tx, gameId, phase);
  for (const seat of snapshot) {
    if (!dead.has(seat.playerId) || answersOnTrigger(infoKindFor(seat.actingAs))) continue;
    await dropOwnNightInfo(tx, gameId, phase, seat, 'died_tonight');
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
    const night = await loadNight(tx, gameId, phase, snapshot);
    if (!hasInfoTurn(night, seat)) throw new AppError('INVALID_STATE', 'This player does not wake tonight');
    if ((await diedWithoutComingBack(tx, gameId, phase)).has(seat.playerId)) throw new AppError('INVALID_STATE', 'This player died tonight, so they get no info.');

    if (input.repeat && !night.steps.some(step => step.seatId === seatId && step.repeat)) {
      throw new AppError('INVALID_STATE', 'This player does not have a second use tonight');
    }
    const ctx = (await loadInfoGrimoire(tx, gameId, phase, night))(seatId, input.repeat);
    const draft = input.draft;
    if (!draft || typeof draft !== 'object' || !validDraft(kind, draft, ctx)) throw new AppError('BAD_REQUEST', 'That info does not fit this character');
    const revivalActionId = startingInfoRevival(night, seatId);
    const counted = await writeAnswer(tx, {
      gameId, phase, snapshot, seat, kind, draft, countsAsTrue: !!input.countsAsTrue, ctx, revivalActionId, repeat: input.repeat,
    });
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'info_sent', payload: { seatId, draft, countsAsTrue: counted } });
    return { ring: [game.st_channel_key] };
  });
}

/**
 * Games of 7 or more, at Start: each Minion learns their Demon (and fellow Minions), the Demon its
 * Minions and bluffs. Released with the role, so it shows on the role card itself.
 */
export async function writeTeamInfoAtStart(tx: Db, gameId: string, fakeDemonInfo: Record<string, InfoDraft> = {}): Promise<void> {
  const { rows: seats } = await tx.query<{ id: string; player_id: string; current_character_id: string }>(
    'select id, player_id, current_character_id from seats where game_id = $1', [gameId]);
  const contextFor = await loadInfoGrimoire(tx, gameId, 'N1');
  const tooSmall = seats.length < TEAM_INFO_MIN_PLAYERS;
  // A draft for a seat that is told no fake Demon info (or in a game too small for Demon info) is a mistake, not something to ignore.
  for (const seatId of Object.keys(fakeDemonInfo)) {
    const seat = seats.find(x => x.id === seatId);
    if (tooSmall || !seat || !startInfoKindFor(seat.current_character_id)) throw new AppError('BAD_REQUEST', 'That seat is not told any Demon info');
  }
  if (tooSmall) return;
  const demon = seats.find(s => getCharacter(s.current_character_id).team === 'demon');
  for (const s of seats) {
    // Told its Demon info like the real Demon, on its role card: the Storyteller's draft, else the seeded suggestion.
    const fakeKind = startInfoKindFor(s.current_character_id);
    if (fakeKind) {
      const ctx = contextFor(s.id);
      const draft = fakeDemonInfo[s.id] ?? suggestInfo(fakeKind, ctx);
      if (!draft) continue;
      if (!validDraft(fakeKind, draft, ctx)) throw new AppError('BAD_REQUEST', 'That Demon info does not fit this character');
      await writeInfo(tx, {
        gameId, phase: 'N1', playerId: s.player_id, infoType: draft.type, text: renderInfo(fakeKind, draft, ctx), truth: 'n_a', note: null,
        ...shownIn(draft, seats.map(x => ({ seatId: x.id, playerId: x.player_id }))), release: true,
      });
      continue;
    }
    const team = getCharacter(s.current_character_id).team;
    if (team !== 'minion' && team !== 'demon') continue;
    const step = team === 'minion' ? 'minion_info' : 'demon_info';
    await writeInfo(tx, {
      gameId, phase: 'N1', playerId: s.player_id, infoType: step, text: renderInfo(step, { type: step }, contextFor(s.id)), truth: 'n_a',
      note: null, shownPlayer1: step === 'minion_info' ? (demon?.player_id ?? null) : null, shownPlayer2: null, shownCharacter: null,
      shownNumber: null, release: true,
    });
    if (step === 'demon_info') {
      await writeToldToDemon(tx, { gameId, phase: 'N1', demon: { seatId: s.id, playerId: s.player_id }, release: true, seats: seats.map(x => ({ seatId: x.id, playerId: x.player_id, characterId: x.current_character_id })), ctx: contextFor(s.id) });
    }
  }
}

/**
 * The Demon is also told who holds each character that is told to the Demon (the Lunatic): one
 * message per character, apart from the Demon's own info. The same minimum player count applies.
 */
async function writeToldToDemon(
  tx: Db,
  a: { gameId: string; phase: string; demon: { seatId: string; playerId: string }; release: boolean; seats: { seatId: string; playerId: string; characterId: string }[]; ctx: InfoContext },
): Promise<void> {
  const told = [...new Set(a.seats.filter(s => moduleOrNull(s.characterId)?.toldToDemon).map(s => s.characterId))];
  for (const characterId of told) {
    const holders = a.seats.filter(s => s.characterId === characterId);
    const draft: InfoDraft = { type: 'players', playerSeatIds: holders.map(h => h.seatId), characterId };
    await writeInfo(tx, {
      gameId: a.gameId, phase: a.phase, playerId: a.demon.playerId, infoType: 'players', text: renderInfo('demon_info', draft, a.ctx), truth: 'n_a',
      note: null, ...shownIn(draft, holders), release: a.release,
    });
  }
}

/** Night 1 in games of 7 or more: Minions learn their Demon; the Demon learns its Minions and bluffs. */
export async function sendTeamInfo(db: Db, gameId: string, step: 'minion_info' | 'demon_info'): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const snapshot = await loadSnapshot(tx, gameId, phase);
    if (snapshot.length === 0 || phase !== 'N1' || game.player_count < TEAM_INFO_MIN_PLAYERS) {
      throw new AppError('INVALID_STATE', 'Minion and Demon info is only for the first night with 7 or more players');
    }
    const team = step === 'minion_info' ? 'minion' : 'demon';
    // Only the team's own seats count: a Lunatic's fake Demon info is the same kind of row.
    const { rows: done } = await tx.query(
      'select 1 from info_given where game_id = $1 and phase = $2 and info_type = $3 and player_id = any($4::uuid[]) limit 1',
      [gameId, phase, step, snapshot.filter(s => getCharacter(s.characterId).team === team).map(s => s.playerId)]);
    if (done.length) throw new AppError('INVALID_STATE', 'Already shown on their role cards');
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
      if (step === 'demon_info') await writeToldToDemon(tx, { gameId, phase, demon: r, release: false, seats: snapshot, ctx });
    }
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'info_sent', payload: { step } });
    return { ring: [game.st_channel_key] };
  });
}

/**
 * At dawn, before release: checks each unreleased answer again against the final grimoire (the
 * kill may have changed after it was sent). The ST's answers stay as written. The Spy's grimoire
 * is a view of the table, so it must include changes made after the ST saved it.
 * An answer the ST counted as true for a Spy or Recluse is left alone.
 */
export async function recheckInfoAtDawn(tx: Db, gameId: string, phase: string): Promise<void> {
  const { rows } = await tx.query<ShownRow & {
    id: string; seat_id: string; acting: string | null; truth: string; step_action_id: string | null; ability_repeat: boolean;
  }>(
    `select i.id, i.info_type, i.step_action_id, i.ability_repeat, s.id as seat_id, np.acting_character_id as acting, s1.id as p1, s2.id as p2,
            i.shown_character_id, i.shown_number, i.info_is_true::text as truth, ${SHOWN_LISTS_SQL}
     from info_given i
     join seats s on s.game_id = i.game_id and s.player_id = i.player_id
     left join night_prompts np on np.seat_id = s.id and np.phase = i.phase and np.kind = 'dusk'
     left join seats s1 on s1.game_id = i.game_id and s1.player_id = i.shown_player_1_id
     left join seats s2 on s2.game_id = i.game_id and s2.player_id = i.shown_player_2_id
     where i.game_id = $1 and i.phase = $2 and i.released_at is null and i.registered_as_note is null
       and ${OWN_NIGHT_INFO_SQL}
       and i.info_type in ('two_players_one_character', 'number', 'character', 'characters', 'grimoire')`,
    [gameId, phase]);
  const contextFor = rows.length ? await loadInfoGrimoire(tx, gameId, phase) : null;
  for (const r of rows) {
    const kind = r.acting ? infoKindFor(r.acting) : null;
    if (!kind) continue;
    const draft = draftOf(r);
    const ctx = contextFor!(r.seat_id, r.ability_repeat);
    if (draft.type === 'grimoire') {
      // The Poisoner can die before the Spy wakes. In that case the real grimoire takes precedence.
      if (!validDraft(kind, draft, ctx)) {
        await tx.query(`update info_given set info_text = $2, info_is_true = 'n_a', shown_player_ids = null, shown_character_ids = null
                        where id = $1`, [r.id, renderInfo(kind, { type: 'grimoire' }, ctx)]);
      } else {
        await tx.query('update info_given set info_text = $2 where id = $1', [r.id, renderInfo(kind, draft, ctx)]);
      }
      continue;
    }
    // What the answer brings with it follows the final grimoire too (a Grandmother made drunk after she was told).
    if (infoHasEffects(kind)) {
      const snapshot = await loadSnapshot(tx, gameId, phase);
      const seat = snapshot.find(x => x.seatId === r.seat_id);
      if (seat) await syncInfoEffects(tx, { gameId, phase, snapshot, seat, kind, draft, ctx, revivalActionId: r.step_action_id });
    }
    const check = checkInfo(kind, draft, ctx);
    // A previously accurate reading can go stale if the ST confirmed the kill after saving it.
    // Preserve deliberate misinformation and registration calls, including a poisoned player's answer.
    const receiver = ctx.seats.find(s => s.seatId === r.seat_id);
    if (r.truth === 'true' && check.truth === 'false' && !check.involvesRegistration && receiver
      && (kind === 'empath' || kind === 'fortuneteller') && isHealthy(receiver, ctx.effects)) {
      const fresh = suggestInfo(kind, ctx);
      if (fresh?.type === 'number') {
        await tx.query('update info_given set shown_number = $2, info_text = $3 where id = $1',
          [r.id, fresh.number, renderInfo(kind, fresh, ctx)]);
        await logEvent(tx, { gameId, phase, actor: 'system', type: 'info_sent', payload: { seatId: r.seat_id, draft: fresh, auto: true } });
        continue;
      }
    }
    // A Spy or Recluse in the answer is the ST's call ("counts as true"); don't overrule it here.
    if (check.involvesRegistration || check.truth === r.truth) continue;
    await tx.query('update info_given set info_is_true = $2 where id = $1', [r.id, check.truth]);
    await logEvent(tx, { gameId, phase, actor: 'system', type: 'info_truth_rechecked', payload: { infoId: r.id, seatId: r.seat_id, from: r.truth, to: check.truth } });
  }
}

const HIDDEN_TYPES = `('role', 'role_reminder', 'nothing')`;

/** Each player's own info this phase, by seat id (for the Storyteller's checklist). */
export async function sentInfoFor(db: Db, gameId: string, phase: string): Promise<Map<string, SentInfo[]>> {
  const { rows } = await db.query<ShownRow & {
    seat_id: string; info_text: string; info_is_true: 'true' | 'false' | 'n_a'; released: boolean; counted: boolean;
    step_action_id: string | null; ability_repeat: boolean;
  }>(
    `select s.id as seat_id, i.info_type, i.info_text, i.info_is_true, i.step_action_id, i.ability_repeat, i.released_at is not null as released,
            i.registered_as_note is not null as counted, s1.id as p1, s2.id as p2, i.shown_character_id, i.shown_number,
            ${SHOWN_LISTS_SQL}
     from info_given i
     join seats s on s.game_id = i.game_id and s.player_id = i.player_id
     left join seats s1 on s1.game_id = i.game_id and s1.player_id = i.shown_player_1_id
     left join seats s2 on s2.game_id = i.game_id and s2.player_id = i.shown_player_2_id
     where i.game_id = $1 and i.phase = $2 and i.info_type not in ${HIDDEN_TYPES} and ${OWN_NIGHT_INFO_SQL}
     order by i.sent_at`,
    [gameId, phase],
  );
  const out = new Map<string, SentInfo[]>();
  for (const r of rows) {
    const list = out.get(r.seat_id) ?? [];
    list.push({
      infoType: r.info_type, text: r.info_text, truth: r.info_is_true, released: r.released, draft: draftOf(r), counted: r.counted,
      ...(r.ability_repeat ? { repeat: true } : {}),
      ...(r.step_action_id ? { revivalActionId: r.step_action_id } : {}),
    });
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
  const registered = !!pick && check.involvesRegistration && shown !== pick.characterId;
  const { rows: [p] } = await tx.query<{ player_id: string }>('select player_id from seats where id = $1', [pickSeatId]);
  await writeInfo(tx, {
    gameId, phase, playerId, infoType: 'character', text: renderInfo(kind, draft, ctx), truth: check.truth,
    note: registered ? REGISTRATION_NOTE : null, shownPlayer1: p?.player_id ?? null, shownPlayer2: null,
    shownCharacter: shown, shownNumber: null, release: false,
  });
}
