import { CUSTOM_SCRIPT_ID, TRAVELLER_ID, type Alignment } from '@/lib/characters';
import { travellerType } from '@/lib/characters/travellers';
import { DECOY_PROMPT } from '@/lib/rules/prompts';
import { cleanName, hashSecret, newChannelKey, newSecret } from '@/server/codes';
import type { Db } from '@/server/db';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { duskWasSent, lockNightGame, type NightGame, type Rings } from '@/server/nightLoad';
import { writePrompt } from '@/server/nightPrompts';
import { playingChannels, refreshTravellerCount, removePlayingSeat } from '@/server/playingSeats';
import { createPlayer, playerNamed } from '@/server/players';

function runningPhase(game: NightGame): string {
  if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');
  return game.current_phase;
}

/** Adds a seat after the original circle. The named player can claim it using the room's usual join flow. */
export async function addTraveller(
  db: Db, gameId: string,
  /** `travellerType`: an official Traveller's id, whose name and ability then win over anything typed. */
  input: { playerName: string; roleName?: string | null; ability?: string | null; travellerType?: string | null; alignment: Alignment },
): Promise<Rings & { seatId: string; playerId: string }> {
  const playerName = cleanName(input.playerName);
  const official = input.travellerType ? travellerType(input.travellerType) : null;
  if (input.travellerType && !official) throw new AppError('BAD_REQUEST', 'Choose a Traveller from the list');
  const roleName = official?.name ?? (input.roleName?.trim() || 'Traveller');
  const ability = official?.ability ?? (input.ability?.trim() || null);
  if (roleName.length > 80) throw new AppError('BAD_REQUEST', 'Enter a Traveller role name of up to 80 characters');
  if (ability && ability.length > 500) throw new AppError('BAD_REQUEST', 'Keep the ability note to 500 characters');
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = runningPhase(game);
    if (game.script_id === CUSTOM_SCRIPT_ID && (!official || !game.custom_role_ids?.includes(official.id))) {
      throw new AppError('BAD_REQUEST', 'Choose a Traveller from this Custom script');
    }
    const { rows: [group] } = await tx.query<{ group_id: string; storyteller_player_id: string | null }>(
      'select group_id, storyteller_player_id from games where id = $1', [gameId],
    );
    const player = await playerNamed(tx, group.group_id, playerName) ?? await createPlayer(tx, group.group_id, playerName);
    const { rows: [existing] } = await tx.query('select id from seats where game_id = $1 and player_id = $2', [gameId, player.id]);
    if (existing || player.id === group.storyteller_player_id) {
      throw new AppError('ALREADY_SEATED', 'That name already has a place in this game');
    }
    if (official) {
      const { rows: [taken] } = await tx.query(
        'select id from seats where game_id = $1 and traveller_type = $2 and traveller_departed_at is null', [gameId, official.id]);
      if (taken) throw new AppError('BAD_REQUEST', `The ${official.name} is already in this game`);
    }

    const { rows: [seat] } = await tx.query<{ id: string }>(
      `insert into seats (game_id, player_id, seat_number, seat_token_hash, channel_key,
                          starting_character_id, starting_alignment, current_character_id, current_alignment,
                          is_traveller, traveller_role, traveller_ability, traveller_type, released_at)
       select $1, $2, coalesce(max(seat_number), 0) + 1, $3, $4, $5, $6, $5, $6, true, $7, $8, $9, now()
       from seats where game_id = $1 returning id`,
      [gameId, player.id, hashSecret(newSecret()), newChannelKey(), TRAVELLER_ID, input.alignment, roleName, ability, official?.id ?? null],
    );
    const { rows: [demon] } = input.alignment === 'evil'
      ? await tx.query<{ player_id: string; display_name: string }>(
          `select s.player_id, p.display_name from seats s join players p on p.id = s.player_id
           join characters c on c.id = s.current_character_id
           where s.game_id = $1 and s.is_alive and s.traveller_departed_at is null and c.team = 'demon' order by s.seat_number limit 1`, [gameId],
        )
      : { rows: [] };
    const teamInfo = input.alignment === 'good' ? 'You are Good.'
      : demon ? `You are Evil. The Demon is ${demon.display_name}.` : 'You are Evil.';
    await tx.query(
      `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_text, shown_player_1_id, info_is_true, released_at)
       values ($1, $2, $3, 'role', $4, $5, $6, 'true', now())`,
      [gameId, phase, player.id, TRAVELLER_ID, teamInfo, demon?.player_id ?? null],
    );
    if (phase.startsWith('N') && await duskWasSent(tx, gameId, phase)) {
      await writePrompt(tx, {
        gameId, phase, seatId: seat.id, kind: 'dusk', characterId: TRAVELLER_ID,
        actingCharacterId: TRAVELLER_ID, aliveAtDusk: true, prompt: DECOY_PROMPT,
      });
    }
    await refreshTravellerCount(tx, gameId);
    await logEvent(tx, {
      gameId, phase, actor: 'st', type: 'traveller_joined',
      payload: { seatId: seat.id, roleName, alignment: input.alignment },
    });
    return { seatId: seat.id, playerId: player.id, ring: await playingChannels(tx, game) };
  });
}

/** A departure removes the live seat, while leaving this player's history intact. */
export async function removeTraveller(db: Db, gameId: string, seatId: string): Promise<Rings> {
  return removePlayingSeat(db, gameId, seatId, { travellerOnly: true });
}
