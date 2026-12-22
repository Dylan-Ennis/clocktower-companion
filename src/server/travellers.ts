import { TRAVELLER_ID, type Alignment } from '@/lib/characters';
import { DECOY_PROMPT } from '@/lib/rules/prompts';
import { cleanName, hashSecret, newChannelKey, newSecret } from '@/server/codes';
import type { Db } from '@/server/db';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { lockNightGame, type NightGame, type Rings } from '@/server/nightLoad';
import { writePrompt } from '@/server/nightPhone';
import { createPlayer, playerNamed } from '@/server/players';
import { isUuid } from '@/server/sql';

function runningPhase(game: NightGame): string {
  if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');
  return game.current_phase;
}

async function updateCount(tx: Db, gameId: string): Promise<void> {
  await tx.query(`update games set traveller_count = (select count(*) from seats
    where game_id = $1 and is_traveller and traveller_departed_at is null) where id = $1`, [gameId]);
}

async function channels(tx: Db, game: NightGame): Promise<string[]> {
  const { rows } = await tx.query<{ channel_key: string }>(
    'select channel_key from seats where game_id = $1 and traveller_departed_at is null', [game.id],
  );
  return [game.st_channel_key, game.table_channel_key, ...rows.map(seat => seat.channel_key)];
}

/** Adds a seat after the original circle. The named player can claim it using the room's usual join flow. */
export async function addTraveller(
  db: Db, gameId: string, input: { playerName: string; roleName: string; ability?: string | null; alignment: Alignment },
): Promise<Rings & { seatId: string; playerId: string }> {
  const playerName = cleanName(input.playerName);
  const roleName = input.roleName.trim();
  const ability = input.ability?.trim() || null;
  if (!roleName || roleName.length > 80) throw new AppError('BAD_REQUEST', 'Enter a Traveller role name of up to 80 characters');
  if (ability && ability.length > 500) throw new AppError('BAD_REQUEST', 'Keep the ability note to 500 characters');
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = runningPhase(game);
    const { rows: [group] } = await tx.query<{ group_id: string; storyteller_player_id: string | null }>(
      'select group_id, storyteller_player_id from games where id = $1', [gameId],
    );
    const player = await playerNamed(tx, group.group_id, playerName) ?? await createPlayer(tx, group.group_id, playerName);
    const { rows: [existing] } = await tx.query('select id from seats where game_id = $1 and player_id = $2', [gameId, player.id]);
    if (existing || player.id === group.storyteller_player_id) {
      throw new AppError('ALREADY_SEATED', 'That name already has a place in this game');
    }

    const { rows: [seat] } = await tx.query<{ id: string }>(
      `insert into seats (game_id, player_id, seat_number, seat_token_hash, channel_key,
                          starting_character_id, starting_alignment, current_character_id, current_alignment,
                          is_traveller, traveller_role, traveller_ability, released_at)
       select $1, $2, coalesce(max(seat_number), 0) + 1, $3, $4, $5, $6, $5, $6, true, $7, $8, now()
       from seats where game_id = $1 returning id`,
      [gameId, player.id, hashSecret(newSecret()), newChannelKey(), TRAVELLER_ID, input.alignment, roleName, ability],
    );
    const { rows: [demon] } = input.alignment === 'evil'
      ? await tx.query<{ player_id: string; display_name: string }>(
          `select s.player_id, p.display_name from seats s join players p on p.id = s.player_id
           join characters c on c.id = s.current_character_id
           where s.game_id = $1 and s.is_alive and c.team = 'demon' order by s.seat_number limit 1`, [gameId],
        )
      : { rows: [] };
    const teamInfo = input.alignment === 'good' ? 'You are Good.'
      : demon ? `You are Evil. The Demon is ${demon.display_name}.` : 'You are Evil.';
    await tx.query(
      `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_text, shown_player_1_id, info_is_true, released_at)
       values ($1, $2, $3, 'role', $4, $5, $6, 'true', now())`,
      [gameId, phase, player.id, TRAVELLER_ID, teamInfo, demon?.player_id ?? null],
    );
    if (phase.startsWith('N')) {
      const { rows: [opened] } = await tx.query(
        "select 1 from night_prompts where game_id = $1 and phase = $2 and kind = 'dusk' limit 1", [gameId, phase],
      );
      if (opened) await writePrompt(tx, {
        gameId, phase, seatId: seat.id, kind: 'dusk', characterId: TRAVELLER_ID,
        actingCharacterId: TRAVELLER_ID, aliveAtDusk: true, prompt: DECOY_PROMPT,
      });
    }
    await updateCount(tx, gameId);
    await logEvent(tx, {
      gameId, phase, actor: 'st', type: 'traveller_joined',
      payload: { seatId: seat.id, roleName, alignment: input.alignment },
    });
    return { seatId: seat.id, playerId: player.id, ring: await channels(tx, game) };
  });
}

/** A departure removes the live seat, while leaving this player's history intact. */
export async function removeTraveller(db: Db, gameId: string, seatId: string): Promise<Rings> {
  if (!isUuid(seatId)) throw new AppError('BAD_REQUEST', 'Choose a Traveller in this game');
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = runningPhase(game);
    const { rows: [seat] } = await tx.query<{ channel_key: string; traveller_departed_at: Date | null }>(
      'select channel_key, traveller_departed_at from seats where game_id = $1 and id = $2 and is_traveller', [gameId, seatId],
    );
    if (!seat) throw new AppError('BAD_REQUEST', 'Choose a Traveller in this game');
    if (seat.traveller_departed_at) return { ring: [] };
    await tx.query('update seats set traveller_departed_at = now(), released_at = now() where id = $1', [seatId]);
    await tx.query('update night_prompts set closed_at = now() where game_id = $1 and phase = $2 and seat_id = $3 and closed_at is null',
      [gameId, phase, seatId]);
    await updateCount(tx, gameId);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'traveller_departed', payload: { seatId } });
    return { ring: [seat.channel_key, ...await channels(tx, game)] };
  });
}
