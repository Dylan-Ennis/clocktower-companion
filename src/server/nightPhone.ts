import type { Db } from '@/server/db';
import { AppError } from '@/server/errors';
import { logEvent, type EventActor } from '@/server/events';
import type { SeatRow } from '@/server/games';
import { charactersForScript, getCharacter, type PromptTargets } from '@/lib/characters';
import { buildNightState } from '@/lib/characters/abilities/state';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import type { PastChoice } from '@/lib/characters/abilities/types';
import { infoKindFor } from '@/lib/rules/info';
import { actingCharacterFor, type NightSeat } from '@/lib/rules/nightChecklist';
import { DECOY_PROMPT, duskPromptFor, excludedPromptSeats, mayChoose, type PlayerPrompt, type PromptHistory } from '@/lib/rules/prompts';
import { loadCarriedEffects } from '@/server/effects';
import { loadNight, loadSnapshot, loadWakeFacts, lockNightGame, nightNumber, type Rings, type SnapshotSeat } from '@/server/nightLoad';
import { answerRavenkeeper, answersOnTrigger, choiceLine, dropOwnNightInfo } from '@/server/nightInfo';
import { isUuid } from '@/server/sql';

/**
 * What a phone may see of its own open prompt. The player list comes from the dusk snapshot,
 * so a death confirmed during the night never shows on anyone's phone before dawn. Someone who
 * only looks dead is dead here, like everywhere a phone can see.
 */
export interface PromptView {
  promptId: string;
  title: string;
  header: string | null;
  /** How many players to choose, unless the answer is "nobody". */
  count: 0 | 1 | 2 | 3;
  /** "Nobody" is an answer too. */
  optional: boolean;
  /** The player also names one of `characters`. */
  chooseCharacter: boolean;
  /** Who may be chosen, by who the table knew as alive at dusk. */
  targets: PromptTargets;
  /** Players who can't be chosen tonight. */
  notSeatIds: string[];
  allowSelf: boolean;
  players: { seatId: string; displayName: string; seatNumber: number; alive: boolean; isYou: boolean }[];
  /** The whole script, the same for everyone. Only when a character is asked for. */
  characters?: { id: string; name: string }[];
}

interface PromptRow {
  id: string;
  phase: string;
  kind: 'dusk' | 'triggered' | 'repeat';
  acting_character_id: string;
  title: string;
  header: string | null;
  choose_count: 0 | 1 | 2 | 3;
  optional: boolean;
  choose_character: boolean;
  targets_must_be: PromptTargets;
  not_seat_ids: string[];
  allow_self: boolean;
  record_as: 'night_action' | 'suspicion';
  waits_for_seat_id: string | null;
}

const PROMPT_COLUMNS = ['id', 'phase', 'kind', 'acting_character_id', 'title', 'header', 'choose_count', 'optional', 'choose_character',
  'targets_must_be', 'not_seat_ids', 'allow_self', 'record_as', 'waits_for_seat_id'].map(c => `np.${c}`).join(', ');

/**
 * A prompt the player can answer. One that waits for another player's choice does not exist for
 * the phone until it is released: the phone gets exactly what a phone with nothing open gets.
 */
const IS_OPEN = 'np.submitted_at is null and np.closed_at is null and (np.waits_for_seat_id is null or np.released_at is not null)';
const AFTER_FIRST_USE = `(np.kind <> 'repeat' or not exists (
  select 1 from night_prompts first_use where first_use.game_id = np.game_id and first_use.phase = np.phase
    and first_use.seat_id = np.seat_id and first_use.kind = 'dusk'
    and first_use.submitted_at is null and first_use.closed_at is null
))`;

/**
 * A prompt still hidden because it waits for another player. Dawn waits for it: the Demon must not
 * lose its night to a wait it knows nothing about. Once released it is like any other prompt.
 */
export const HIDDEN_PROMPT = 'np.waits_for_seat_id is not null and np.released_at is null';

const OPEN_PROMPT = `
  select ${PROMPT_COLUMNS}, g.script_id
  from night_prompts np join games g on g.id = np.game_id
  where np.game_id = $1 and np.seat_id = $2 and np.phase = g.current_phase and ${IS_OPEN} and ${AFTER_FIRST_USE}`;

/**
 * What each seat's prompt depends on from before tonight: the choice it made last night, the last
 * one it made at all, and whether its once-per-game ability is spent. A choice is one the player
 * made on a real prompt as the same character, on a night they were not exorcised.
 */
export async function loadPromptHistory(tx: Db, gameId: string, phase: string): Promise<(seat: NightSeat) => Pick<PromptHistory, 'lastNight' | 'lastActed' | 'used'>> {
  const { rows: choices } = await tx.query<{
    seat_id: string; phase: string; acting_character_id: string; t1: string | null; t2: string | null; t3: string | null; target_character_id: string | null;
    since_role_change: boolean;
  }>(
    `select np.seat_id, np.phase, np.acting_character_id, t1.id as t1, t2.id as t2, t3.id as t3, a.target_character_id,
       not exists (
         select 1 from role_changes rc where rc.game_id = a.game_id and rc.player_id = a.player_id
           and rc.recorded_at > a.submitted_at and rc.from_character_id is distinct from rc.to_character_id
       ) as since_role_change
     from night_prompts np
     join seats s on s.id = np.seat_id
     join night_actions a on a.game_id = np.game_id and (a.phase = np.phase or a.repeat_phase = np.phase)
                         and a.player_id = s.player_id and a.character_id_used = np.acting_character_id
     left join seats t1 on t1.game_id = np.game_id and t1.player_id = a.target_1_id
     left join seats t2 on t2.game_id = np.game_id and t2.player_id = a.target_2_id
     left join seats t3 on t3.game_id = np.game_id and t3.player_id = a.target_3_id
     where np.game_id = $1 and np.phase <> $2 and np.kind = 'dusk' and np.record_as = 'night_action' and np.submitted_at is not null`, [gameId, phase]);
  const { rows: exorcisms } = await tx.query<{ seat_id: string; phase: string }>(
    `select s.id as seat_id, e.phase from status_effects e join seats s on s.game_id = e.game_id and s.player_id = e.player_id
     where e.game_id = $1 and e.effect = 'exorcised'`, [gameId]);
  const carried = await loadCarriedEffects(tx, gameId, phase);

  return seat => {
    const acting = actingCharacterFor(seat);
    const made = choices
      .filter(c => c.seat_id === seat.seatId && c.acting_character_id === acting.id
        && (!acting.promptOnce || c.since_role_change)
        && !exorcisms.some(e => e.seat_id === seat.seatId && e.phase === c.phase))
      .map((c): PastChoice & { night: number } => {
        const targetSeatIds = [c.t1, c.t2, c.t3].filter((t): t is string => t !== null);
        return { night: nightNumber(c.phase), targetSeatIds, characterId: c.target_character_id, choseNobody: targetSeatIds.length === 0 && c.target_character_id === null };
      })
      .sort((a, b) => a.night - b.night);
    return {
      lastNight: made.find(c => c.night === nightNumber(phase) - 1) ?? null,
      lastActed: made.at(-1) ?? null,
      used: (acting.promptOnce === true && made.some(c => !c.choseNobody))
        || carried.some(e => e.effect === 'used' && e.seatId === seat.seatId && e.sourceCharacterId === acting.id),
    };
  };
}

/** Sends a seat its prompt. With `waitsForSeatId` it stays hidden until that seat has chosen (see `releaseWaiting`). */
export async function writePrompt(tx: Db, p: {
  gameId: string; phase: string; seatId: string; kind: 'dusk' | 'triggered' | 'repeat'; characterId: string; actingCharacterId: string; aliveAtDusk: boolean;
  prompt: PlayerPrompt; waitsForSeatId?: string | null;
}): Promise<void> {
  const { prompt } = p;
  await tx.query(
    `insert into night_prompts (game_id, phase, seat_id, kind, character_id, acting_character_id, alive_at_dusk, title, header, choose_count,
                                allow_self, record_as, optional, choose_character, targets_must_be, not_seat_ids, waits_for_seat_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::uuid[], $17)`,
    [p.gameId, p.phase, p.seatId, p.kind, p.characterId, p.actingCharacterId, p.aliveAtDusk, prompt.title, prompt.header, prompt.count,
      prompt.allowSelf, prompt.recordAs, prompt.optional, prompt.chooseCharacter, prompt.targets, prompt.notSeatIds, p.waitsForSeatId ?? null]);
}

export async function writeRepeatPrompt(
  tx: Db, gameId: string, phase: string, seat: NightSeat, prompt: PlayerPrompt, previouslyUsed: boolean,
): Promise<void> {
  if (!seat.repeatAbility || previouslyUsed || prompt.recordAs !== 'night_action') return;
  const { rows } = await tx.query("select 1 from night_prompts where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'repeat'",
    [gameId, phase, seat.seatId]);
  if (rows.length) return;
  await writePrompt(tx, {
    gameId, phase, seatId: seat.seatId, kind: 'repeat', characterId: seat.characterId, actingCharacterId: actingCharacterFor(seat).id,
    aliveAtDusk: seat.aliveAtDusk, prompt: { ...prompt, header: 'Use your ability a second time.' },
  });
}

/** Give a borrowed or restored ability its normal prompt while preserving the physical dusk snapshot. */
export async function refreshGrantedPrompt(tx: Db, gameId: string, phase: string, seatId: string): Promise<void> {
  const snapshot = await loadSnapshot(tx, gameId, phase);
  const seat = snapshot.find(s => s.seatId === seatId);
  if (!seat) return; // The ordinary Dusk flow reads grants made before the night opens.
  const acting = actingCharacterFor(seat);
  const wakeFacts = await loadWakeFacts(tx, gameId, nightNumber(phase));
  const historyOf = await loadPromptHistory(tx, gameId, phase);
  const prompt = duskPromptFor(seat, nightNumber(phase), wakeFacts.becameDemonTodaySeatId,
    { ...wakeFacts, ...historyOf(seat), seats: snapshot });
  await writeRepeatPrompt(tx, gameId, phase, seat, prompt, historyOf(seat).used);
  if (seat.realPrompt && seat.answered) return;
  await tx.query(
    `update night_prompts set id = gen_random_uuid(), acting_character_id = $4, title = $5, header = $6,
         choose_count = $7, allow_self = $8, record_as = $9, optional = $10, choose_character = $11,
         targets_must_be = $12, not_seat_ids = $13::uuid[], sent_at = now(), submitted_at = null
     where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'dusk'`,
    [gameId, phase, seatId, acting.id, prompt.title, seat.abilityCharacterId ? 'You have the ' + acting.name + ' ability.' : prompt.header,
      prompt.count, prompt.allowSelf, prompt.recordAs, prompt.optional, prompt.chooseCharacter, prompt.targets, prompt.notSeatIds]);
}

/** Replace a dead seat's decoy when a revival gives them a turn, and restore it if that turn is undone. */
export async function syncRevivedPrompts(tx: Db, gameId: string, phase: string): Promise<string[]> {
  const { rows: [{ needed }] } = await tx.query<{ needed: boolean }>(
    `select exists (select 1 from revivals where game_id = $1 and phase = $2)
         or exists (select 1 from night_prompts where game_id = $1 and phase = $2 and kind = 'dusk'
                    and not alive_at_dusk and record_as = 'night_action') as needed`, [gameId, phase]);
  if (!needed) return [];

  const snapshot = await loadSnapshot(tx, gameId, phase);
  const deadAtDusk = snapshot.filter(s => !s.aliveAtDusk);
  if (!deadAtDusk.length) return [];
  const night = await loadNight(tx, gameId, phase, snapshot);
  const wakeFacts = await loadWakeFacts(tx, gameId, night.night);
  const historyOf = await loadPromptHistory(tx, gameId, phase);
  const ring: string[] = [];
  for (const seat of deadAtDusk) {
    const index = night.steps.findIndex(s => s.seatId === seat.seatId && s.actingAs === seat.actingAs);
    const atTurn = index < 0 ? null : buildNightState(night, index);
    const alive = atTurn?.seats.some(s => s.seatId === seat.seatId && (s.alive || s.regainedAbility));
    const prompt = atTurn && alive ? duskPromptFor({ ...seat, aliveAtDusk: true }, night.night, wakeFacts.becameDemonTodaySeatId, {
      ...wakeFacts, ...historyOf(seat), seats: snapshot,
      used: atTurn.effects.some(e => e.seatId === seat.seatId && e.effect === 'used' && e.sourceCharacterId === seat.actingAs),
    }) : DECOY_PROMPT;
    const real = prompt.recordAs === 'night_action';
    if (real === seat.realPrompt) continue;

    if (!real) {
      // A confirmed later step remains available to undo. A choice without a confirmation no longer has a turn to act in.
      await tx.query('delete from night_actions where game_id = $1 and (phase = $2 or repeat_phase = $2) and player_id = $3 and outcome is null',
        [gameId, phase, seat.playerId]);
      await dropOwnNightInfo(tx, gameId, phase, seat, 'revival_reversed');
    }
    // Keep the original dusk snapshot and rotate the question ID so an old tap cannot answer the replacement.
    await tx.query(
      `update night_prompts set id = gen_random_uuid(), title = $4, header = $5, choose_count = $6, allow_self = $7,
                                record_as = $8, optional = $9, choose_character = $10, targets_must_be = $11,
                                not_seat_ids = $12::uuid[], sent_at = now(),
                                submitted_at = case when $8 = 'suspicion' and exists (
                                  select 1 from suspicion_picks where game_id = $1 and phase = $2 and player_id = $13
                                ) then now() end
       where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'dusk'`,
      [gameId, phase, seat.seatId, prompt.title, prompt.header, prompt.count, prompt.allowSelf, prompt.recordAs,
        prompt.optional, prompt.chooseCharacter, prompt.targets, prompt.notSeatIds, seat.playerId]);
    ring.push(seat.channelKey);
  }
  return ring;
}

/**
 * Brings tonight's unanswered prompts that wait for this seat up to date with whom it chose: lets
 * those still hidden through (unless `release` is false), and says it above the question, in place
 * of what stood there. An answered prompt keeps what its player read (`untoldChoices` tells them
 * the rest at dawn). Returns the doorbell channels of the phones that have something new.
 */
export async function releaseWaiting(
  tx: Db, gameId: string, phase: string, waitsFor: Pick<SnapshotSeat, 'seatId' | 'playerId' | 'characterId'>,
  snapshot: SnapshotSeat[], actor: EventActor, release = true,
): Promise<string[]> {
  const { rows } = await tx.query<{ id: string; seat_id: string; header: string | null; released: boolean; channel_key: string }>(
    `select np.id, np.seat_id, np.header, np.released_at is not null as released, s.channel_key
     from night_prompts np join seats s on s.id = np.seat_id
     where np.game_id = $1 and np.phase = $2 and np.waits_for_seat_id = $3 and np.submitted_at is null and np.closed_at is null
       and ($4::boolean or np.released_at is not null)`, [gameId, phase, waitsFor.seatId, release]);
  if (!rows.length) return [];
  const { rows: [chose] } = await tx.query<{ targets: (string | null)[] }>(
    'select array[target_1_id, target_2_id, target_3_id] as targets from night_actions where game_id = $1 and phase = $2 and player_id = $3',
    [gameId, phase, waitsFor.playerId]);
  const line = choiceLine(waitsFor.characterId, snapshot, chose ? chose.targets.flatMap(t => snapshot.find(s => s.playerId === t)?.seatId ?? []) : null);
  const rings: string[] = [];
  for (const p of rows) {
    // Until it is released the header is the question's own; after that, this line is its last part.
    const own = p.released ? p.header!.slice(0, Math.max(0, p.header!.indexOf(` · The ${getCharacter(waitsFor.characterId).name} `))) : p.header;
    const header = own ? `${own} · ${line}` : line;
    if (p.released && header === p.header) continue;
    await tx.query('update night_prompts set header = $2, released_at = coalesce(released_at, now()) where id = $1', [p.id, header]);
    if (!p.released) await logEvent(tx, { gameId, phase, actor, type: 'prompt_released', payload: { seatId: p.seat_id, waitedForSeatId: waitsFor.seatId } });
    rings.push(p.channel_key);
  }
  return rings;
}

/** Does this seat have a prompt waiting? (For the phone's screen choice.) */
export async function hasOpenPrompt(db: Db, seat: SeatRow): Promise<boolean> {
  const { rows } = await db.query(`${OPEN_PROMPT} limit 1`, [seat.gameId, seat.id]);
  return rows.length > 0;
}

function characterOptions(prompt: PromptRow, scriptId: string) {
  const characters = charactersForScript(scriptId);
  return moduleOrNull(prompt.acting_character_id)?.promptGoodCharacter
    ? characters.filter(character => character.defaultAlignment === 'good')
    : characters;
}

function targetRules(p: PromptRow, snapshot: SnapshotSeat[]) {
  // A Traveller added after dusk must be excluded from the real prompt too.
  const notSeatIds = p.record_as === 'night_action'
    ? excludedPromptSeats(getCharacter(p.acting_character_id), p.not_seat_ids, snapshot)
    : p.not_seat_ids;
  return { targets: p.targets_must_be, notSeatIds, allowSelf: p.allow_self };
}

/** The oldest open prompt for this seat tonight, or null. */
export async function openPrompt(db: Db, seat: SeatRow): Promise<PromptView | null> {
  const { rows } = await db.query<PromptRow & { script_id: string }>(`${OPEN_PROMPT} order by np.kind = 'repeat', np.sent_at, np.kind limit 1`, [seat.gameId, seat.id]);
  const p = rows[0];
  if (!p) return null;
  const snapshot = await loadSnapshot(db, seat.gameId, p.phase);
  return {
    promptId: p.id,
    title: p.title,
    header: p.header,
    count: p.choose_count,
    optional: p.optional,
    chooseCharacter: p.choose_character,
    ...targetRules(p, snapshot),
    players: snapshot.map(s => ({
      seatId: s.seatId, displayName: s.displayName, seatNumber: s.seatNumber, alive: s.aliveAtDusk && !s.looksDead, isYou: s.seatId === seat.id,
    })),
    ...(p.choose_character ? { characters: characterOptions(p, p.script_id).map(c => ({ id: c.id, name: c.name })) } : {}),
  };
}

/** Whether a choice answers this prompt. The phone already keeps to it, but a phone is never trusted. */
function answers(p: PromptRow, seatId: string, scriptId: string, snapshot: SnapshotSeat[], targets: string[], characterId: string | null): boolean {
  if (p.optional && targets.length === 0 && characterId === null) return true; // nobody
  const rules = targetRules(p, snapshot);
  return targets.length === p.choose_count
    && new Set(targets).size === targets.length
    && targets.every(t => snapshot.some(s => s.seatId === t && mayChoose(rules, seatId, s)))
    && (p.choose_character ? characterOptions(p, scriptId).some(c => c.id === characterId) : characterId === null);
}

/** Records the player's choice. The response never echoes it back. */
export async function submitPrompt(db: Db, seat: SeatRow, input: {
  promptId: string; targetSeatIds: string[]; characterId?: string | null; displayedHeader?: string | null;
}): Promise<Rings> {
  if (!isUuid(input.promptId)) throw new AppError('PROMPT_CLOSED', 'That prompt is no longer open');
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, seat.gameId);
    // The seat may have been released (and its token changed) since this phone was identified.
    const { rows: still } = await tx.query(
      'select 1 from seats where id = $1 and seat_token_hash = $2 and released_at is null for share', [seat.id, seat.tokenHash]);
    if (!still.length) throw new AppError('FORBIDDEN', 'This phone is not seated in this game');
    // Claim the prompt first: a second or racing submission finds nothing left to claim.
    const { rows } = await tx.query<PromptRow>(
      `update night_prompts np set submitted_at = now()
       where np.id = $1 and np.seat_id = $2 and np.game_id = $3 and np.phase = $4 and ${IS_OPEN} and ${AFTER_FIRST_USE}
       returning ${PROMPT_COLUMNS}`,
      [input.promptId, seat.id, seat.gameId, game.current_phase],
    );
    const p = rows[0];
    if (!p) throw new AppError('PROMPT_CLOSED', 'That prompt is no longer open');
    // Keep the prompt open if the phone confirmed before it saw the updated choice.
    if (p.waits_for_seat_id !== null && input.displayedHeader !== undefined && input.displayedHeader !== p.header) {
      throw new AppError('PROMPT_CHANGED', 'This question changed. Check the update and confirm again.');
    }

    const snapshot = await loadSnapshot(tx, seat.gameId, p.phase);
    const playerOf = new Map(snapshot.map(s => [s.seatId, s.playerId]));
    const targets = input.targetSeatIds;
    const characterId = input.characterId ?? null;
    const { rows: [{ script_id: scriptId }] } = await tx.query<{ script_id: string }>('select script_id from games where id = $1', [seat.gameId]);
    // Throwing rolls back the claim, so the prompt stays open for a corrected choice.
    if (!answers(p, seat.id, scriptId, snapshot, targets, characterId)) {
      throw new AppError('INVALID_TARGETS', p.choose_character ? 'That choice does not fit. Choose again.' : 'Choose the right number of players');
    }
    const [t1, t2, t3] = targets.map(t => playerOf.get(t)!);

    if (p.record_as === 'night_action') {
      // There is an action already if the Storyteller confirmed what happens whatever they choose
      // (`actsUnanswered`). The choice goes into it, and that step is then out of date if it changes it.
      const repeat = p.kind === 'repeat';
      const phaseColumn = repeat ? 'repeat_phase' : 'phase';
      const indexPredicate = repeat ? ' where repeat_phase is not null' : '';
      await tx.query(
        `insert into night_actions (game_id, ${phaseColumn}, player_id, character_id_used, target_1_id, target_2_id, target_3_id, target_character_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (game_id, ${phaseColumn}, player_id)${indexPredicate} do update set target_1_id = excluded.target_1_id, target_2_id = excluded.target_2_id,
           target_3_id = excluded.target_3_id, target_character_id = excluded.target_character_id, submitted_at = excluded.submitted_at`,
        [seat.gameId, p.phase, seat.playerId, p.acting_character_id, t1 ?? null, t2 ?? null, t3 ?? null, characterId],
      );
      // The one exception to "all info at dawn": the Ravenkeeper's preset answer shows at once.
      const kind = infoKindFor(p.acting_character_id);
      if (p.kind === 'triggered' && kind && answersOnTrigger(kind)) {
        await answerRavenkeeper(tx, seat.gameId, p.phase, seat.id, seat.playerId, targets[0], kind);
      }
    } else {
      await tx.query(
        'insert into suspicion_picks (game_id, phase, player_id, suspected_player_id) values ($1, $2, $3, $4)',
        [seat.gameId, p.phase, seat.playerId, t1],
      );
    }
    await logEvent(tx, {
      gameId: seat.gameId, phase: p.phase, actor: `seat:${seat.id}`, type: 'prompt_submitted',
      payload: { promptId: p.id, kind: p.kind, targetSeatIds: targets, ...(characterId === null ? {} : { characterId }) },
    });
    const me = snapshot.find(s => s.seatId === seat.id);
    const released = me && p.kind === 'dusk'
      ? await releaseWaiting(tx, seat.gameId, p.phase, me, snapshot, `seat:${seat.id}`) : [];
    return { ring: [game.st_channel_key, ...released] };
  });
}
