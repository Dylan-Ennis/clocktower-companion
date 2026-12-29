import type { Db } from '@/server/db';

/** `holder` has the character that makes the pair. `other` is null once the Storyteller ended it. Both are player ids. */
export interface TwinPair { holder: string; other: string | null }

/**
 * Every twin pair of the game, oldest first: those picked in a night step (what the twins were told),
 * and those the Storyteller set by hand (`saveOverride`).
 */
export async function twinPairs(db: Db, gameId: string, characterIds: string[]): Promise<TwinPair[]> {
  const { rows } = await db.query<TwinPair>(
    `select holder, other from (
       select i.shown_player_ids[1]::text as holder, i.player_id::text as other, i.sent_at as at
       from info_given i join night_actions a on a.id = i.step_action_id
       where i.game_id = $1 and a.character_id_used = any($2::text[]) and i.shown_character_id = a.character_id_used
       union all
       select e.payload->>'playerId', s.player_id::text, e.at
       from events e left join seats s on s.game_id = e.game_id and s.id::text = e.payload->>'new'
       where e.game_id = $1 and e.type = 'storyteller_override' and e.payload->>'field' = 'twin'
     ) pairs order by at`, [gameId, characterIds]);
  return rows;
}
