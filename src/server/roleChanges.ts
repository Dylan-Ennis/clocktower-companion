import { getCharacter, type Alignment } from '@/lib/characters';
import type { Db } from '@/server/db';
import { logEvent } from '@/server/events';

/** Deliver an immediate, private role update, whether it came from a ruling or an ability. */
export async function notifyRoleChange(tx: Db, gameId: string, phase: string, change: {
  seatId: string; playerId: string; characterId: string | null; alignment: Alignment; stepActionId?: string;
}): Promise<void> {
  const { seatId, playerId, characterId, alignment, stepActionId } = change;
  if (characterId) {
    if (phase.startsWith('N')) {
      await tx.query(
        'update night_prompts set closed_at = now() where game_id = $1 and phase = $2 and seat_id = $3 and closed_at is null',
        [gameId, phase, seatId]);
    }
    await tx.query(
      `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_is_true, released_at, step_action_id)
       values ($1, $2, $3, 'role_reminder', $4, 'true', now(), $5)`,
      [gameId, phase, playerId, characterId, stepActionId ?? null]);
  }
  const body = characterId
    ? `Your character is now ${getCharacter(characterId).name}. Your alignment is ${alignment}.`
    : `Your alignment is now ${alignment}.`;
  await logEvent(tx, { gameId, phase, actor: 'st', type: 'storyteller_message', payload: { seatId, body } });
}
