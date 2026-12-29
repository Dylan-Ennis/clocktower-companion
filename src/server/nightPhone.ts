import type { Db } from '@/server/db';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import type { SeatRow } from '@/server/games';
import { charactersForScript, getCharacter, type PromptTargets } from '@/lib/characters';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { infoKindFor } from '@/lib/rules/info';
import { excludedPromptSeats, mayChoose } from '@/lib/rules/prompts';
import { actionPhaseColumn, loadSnapshot, lockNightGame, type PromptKind, type Rings, type SnapshotSeat } from '@/server/nightLoad';
import { answerRavenkeeper, answersOnTrigger } from '@/server/nightInfo';
import { releaseWaiting } from '@/server/nightPrompts';
import { reconcileRavenkeeper } from '@/server/nightSt';
import { isUuid } from '@/server/sql';
import { resolveImmediateChoices } from '@/server/steps';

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
  kind: PromptKind;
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
  select ${PROMPT_COLUMNS}, g.script_id, g.custom_role_ids
  from night_prompts np join games g on g.id = np.game_id
  where np.game_id = $1 and np.seat_id = $2 and np.phase = g.current_phase and ${IS_OPEN} and ${AFTER_FIRST_USE}`;

/** Does this seat have a prompt waiting? (For the phone's screen choice.) */
export async function hasOpenPrompt(db: Db, seat: SeatRow): Promise<boolean> {
  const { rows } = await db.query(`${OPEN_PROMPT} limit 1`, [seat.gameId, seat.id]);
  return rows.length > 0;
}

type PromptScript = { script_id: string; custom_role_ids: string[] | null };

function characterOptions(prompt: PromptRow, script: PromptScript) {
  const characters = charactersForScript(script.script_id, script.custom_role_ids);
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
  const { rows } = await db.query<PromptRow & PromptScript>(`${OPEN_PROMPT} order by np.kind = 'repeat', np.sent_at, np.kind limit 1`, [seat.gameId, seat.id]);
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
    ...(p.choose_character ? { characters: characterOptions(p, p).map(c => ({ id: c.id, name: c.name })) } : {}),
  };
}

/** Whether a choice answers this prompt. The phone already keeps to it, but a phone is never trusted. */
function answers(p: PromptRow, seatId: string, script: PromptScript, snapshot: SnapshotSeat[], targets: string[], characterId: string | null): boolean {
  if (p.optional && targets.length === 0 && characterId === null) return true; // nobody
  const rules = targetRules(p, snapshot);
  return targets.length === p.choose_count
    && new Set(targets).size === targets.length
    && targets.every(t => snapshot.some(s => s.seatId === t && mayChoose(rules, seatId, s)))
    && (p.choose_character ? characterOptions(p, script).some(c => c.id === characterId) : characterId === null);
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
    // Throwing rolls back the claim, so the prompt stays open for a corrected choice.
    if (!answers(p, seat.id, game, snapshot, targets, characterId)) {
      throw new AppError('INVALID_TARGETS', p.choose_character ? 'That choice does not fit. Choose again.' : 'Choose the right number of players');
    }
    const [t1, t2, t3] = targets.map(t => playerOf.get(t)!);

    if (p.record_as === 'night_action') {
      // There is an action already if the Storyteller confirmed what happens whatever they choose
      // (`actsUnanswered`). The choice goes into it, and that step is then out of date if it changes it.
      const phaseColumn = actionPhaseColumn(p.kind);
      const indexPredicate = phaseColumn === 'phase' ? '' : ` where ${phaseColumn} is not null`;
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
    const changed = p.record_as === 'night_action' ? await resolveImmediateChoices(tx, seat.gameId, p.phase, snapshot) : [];
    // A late protection or poison can change who the Demon's attack kills.
    const effect = moduleOrNull(p.acting_character_id)?.autoEffect?.effect;
    const saved = effect === 'protected' || effect === 'poisoned'
      ? await reconcileRavenkeeper(tx, game, p.phase, snapshot) : [];
    return { ring: [game.st_channel_key, ...released, ...changed, ...saved] };
  });
}
