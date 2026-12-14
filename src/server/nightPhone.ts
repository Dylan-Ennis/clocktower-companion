import type { Db } from '@/server/db';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import type { SeatRow } from '@/server/games';
import { infoKindFor } from '@/lib/rules/info';
import { loadSnapshot, lockNightGame, type Rings } from '@/server/night';
import { answerRavenkeeper, answersOnTrigger } from '@/server/nightInfo';
import { isUuid } from '@/server/sql';

/**
 * What a phone may see of its own open prompt. The player list comes from the dusk snapshot,
 * so a death confirmed during the night never shows on anyone's phone before dawn.
 */
export interface PromptView {
  promptId: string;
  title: string;
  header: string | null;
  count: 1 | 2;
  allowSelf: boolean;
  players: { seatId: string; displayName: string; seatNumber: number; alive: boolean; isYou: boolean }[];
}

interface PromptRow {
  id: string;
  phase: string;
  kind: 'dusk' | 'triggered';
  acting_character_id: string;
  title: string;
  header: string | null;
  choose_count: 1 | 2;
  allow_self: boolean;
  record_as: 'night_action' | 'suspicion';
}

const OPEN_PROMPT = `
  select np.id, np.phase, np.kind, np.acting_character_id, np.title, np.header, np.choose_count, np.allow_self, np.record_as
  from night_prompts np join games g on g.id = np.game_id
  where np.game_id = $1 and np.seat_id = $2 and np.phase = g.current_phase
    and np.submitted_at is null and np.closed_at is null`;

/** Does this seat have a prompt waiting? (For the phone's screen choice.) */
export async function hasOpenPrompt(db: Db, seat: SeatRow): Promise<boolean> {
  const { rows } = await db.query(`${OPEN_PROMPT} limit 1`, [seat.gameId, seat.id]);
  return rows.length > 0;
}

/** The oldest open prompt for this seat tonight, or null. */
export async function openPrompt(db: Db, seat: SeatRow): Promise<PromptView | null> {
  const { rows } = await db.query<PromptRow>(`${OPEN_PROMPT} order by np.sent_at, np.kind limit 1`, [seat.gameId, seat.id]);
  const p = rows[0];
  if (!p) return null;
  const snapshot = await loadSnapshot(db, seat.gameId, p.phase);
  return {
    promptId: p.id,
    title: p.title,
    header: p.header,
    count: p.choose_count,
    allowSelf: p.allow_self,
    players: snapshot.map(s => ({
      seatId: s.seatId, displayName: s.displayName, seatNumber: s.seatNumber, alive: s.aliveAtDusk, isYou: s.seatId === seat.id,
    })),
  };
}

/** Records the player's choice. The response never echoes it back. */
export async function submitPrompt(db: Db, seat: SeatRow, input: { promptId: string; targetSeatIds: string[] }): Promise<Rings> {
  if (!isUuid(input.promptId)) throw new AppError('PROMPT_CLOSED', 'That prompt is no longer open');
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, seat.gameId);
    // The seat may have been released (and its token changed) since this phone was identified.
    const { rows: still } = await tx.query(
      'select 1 from seats where id = $1 and seat_token_hash = $2 and released_at is null for share', [seat.id, seat.tokenHash]);
    if (!still.length) throw new AppError('FORBIDDEN', 'This phone is not seated in this game');
    // Claim the prompt first: a second or racing submission finds nothing left to claim.
    const { rows } = await tx.query<PromptRow>(
      `update night_prompts set submitted_at = now()
       where id = $1 and seat_id = $2 and game_id = $3 and phase = $4 and submitted_at is null and closed_at is null
       returning id, phase, kind, acting_character_id, title, header, choose_count, allow_self, record_as`,
      [input.promptId, seat.id, seat.gameId, game.current_phase],
    );
    const p = rows[0];
    if (!p) throw new AppError('PROMPT_CLOSED', 'That prompt is no longer open');

    const snapshot = await loadSnapshot(tx, seat.gameId, p.phase);
    const playerOf = new Map(snapshot.map(s => [s.seatId, s.playerId]));
    const targets = input.targetSeatIds;
    const valid =
      targets.length === p.choose_count &&
      new Set(targets).size === targets.length &&
      targets.every(t => playerOf.has(t)) &&
      (p.allow_self || !targets.includes(seat.id));
    // Throwing rolls back the claim, so the prompt stays open for a corrected choice.
    if (!valid) throw new AppError('INVALID_TARGETS', 'Choose the right number of players');
    const [t1, t2] = targets.map(t => playerOf.get(t)!);

    if (p.record_as === 'night_action') {
      await tx.query(
        `insert into night_actions (game_id, phase, player_id, character_id_used, target_1_id, target_2_id)
         values ($1, $2, $3, $4, $5, $6)`,
        [seat.gameId, p.phase, seat.playerId, p.acting_character_id, t1, t2 ?? null],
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
      payload: { promptId: p.id, kind: p.kind, targetSeatIds: targets },
    });
    return { ring: [game.st_channel_key] };
  });
}
