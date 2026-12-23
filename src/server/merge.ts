import type { Db } from '@/server/db';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { isUuid } from '@/server/sql';

/** Every column that references players(id). A test checks this against the database's own foreign keys. */
export const PLAYER_REFERENCES: readonly { table: string; column: string }[] = [
  { table: 'seats', column: 'player_id' },
  { table: 'games', column: 'storyteller_player_id' },
  { table: 'game_setup', column: 'red_herring_player_id' },
  { table: 'night_actions', column: 'player_id' },
  { table: 'night_actions', column: 'target_1_id' },
  { table: 'night_actions', column: 'target_2_id' },
  { table: 'night_actions', column: 'target_3_id' },
  { table: 'status_effects', column: 'player_id' },
  { table: 'status_effects', column: 'source_player_id' },
  { table: 'info_given', column: 'player_id' },
  { table: 'info_given', column: 'shown_player_1_id' },
  { table: 'info_given', column: 'shown_player_2_id' },
  { table: 'role_changes', column: 'player_id' },
  { table: 'deaths', column: 'player_id' },
  { table: 'deaths', column: 'caused_by_player_id' },
  { table: 'revivals', column: 'player_id' },
  { table: 'nominations', column: 'nominator_id' },
  { table: 'nominations', column: 'nominee_id' },
  { table: 'nominations', column: 'executed_player_id' },
  { table: 'votes', column: 'voter_id' },
  { table: 'day_abilities', column: 'player_id' },
  { table: 'day_abilities', column: 'target_id' },
  { table: 'suspicion_picks', column: 'player_id' },
  { table: 'suspicion_picks', column: 'suspected_player_id' },
  { table: 'exiles', column: 'traveller_id' },
  { table: 'exiles', column: 'called_by_id' },
  { table: 'exile_supports', column: 'player_id' },
  { table: 'conversation_members', column: 'player_id' },
  { table: 'chat_messages', column: 'sender_player_id' },
];

/** Columns that hold a list of player ids. They have no foreign key, so a test checks this list against the columns' types. */
export const PLAYER_LIST_REFERENCES: readonly { table: string; column: string }[] = [
  { table: 'info_given', column: 'shown_player_ids' },
];

/** Games a player took part in: seated, or as the Storyteller. */
const GAMES_OF = `
  select g.id, g.status from games g
  where g.storyteller_player_id = $1 or exists (select 1 from seats s where s.game_id = g.id and s.player_id = $1)`;

/**
 * Merges two records of the same person in a group: every row moves to the kept player, and
 * the merged player is removed. The kept player's name stays. This can't be undone.
 */
export async function mergePlayers(db: Db, groupId: string, input: { fromPlayerId: string; keepPlayerId: string }): Promise<void> {
  const { fromPlayerId: from, keepPlayerId: keep } = input;
  if (!isUuid(from) || !isUuid(keep) || from === keep) throw new AppError('BAD_REQUEST', 'Choose two different players');
  await db.transaction(async tx => {
    const { rows: found } = await tx.query<{ id: string }>(
      'select id from players where group_id = $1 and id = any($2) order by id for update', [groupId, [from, keep]]);
    if (found.length !== 2) throw new AppError('BAD_REQUEST', 'Both players must be in this group');

    const { rows: fromGames } = await tx.query<{ id: string; status: string }>(GAMES_OF, [from]);
    const { rows: keepGames } = await tx.query<{ id: string; status: string }>(GAMES_OF, [keep]);
    // A game that never started (lobby or setup) dealt no roles and may simply be abandoned,
    // so only a game in progress blocks the merge.
    if ([...fromGames, ...keepGames].some(g => g.status === 'in_progress')) {
      throw new AppError('INVALID_STATE', 'Wait until their current game has ended');
    }
    const keepIds = new Set(keepGames.map(g => g.id));
    if (fromGames.some(g => keepIds.has(g.id))) {
      throw new AppError('INVALID_STATE', 'These two played in the same game, so they are different people');
    }

    for (const { table, column } of PLAYER_REFERENCES) {
      // Identifiers come from the fixed list above, never from input.
      await tx.query(`update ${table} set ${column} = $2 where ${column} = $1`, [from, keep]);
    }
    for (const { table, column } of PLAYER_LIST_REFERENCES) {
      await tx.query(`update ${table} set ${column} = array_replace(${column}, $1::uuid, $2::uuid) where $1::uuid = any(${column})`, [from, keep]);
    }
    for (const g of fromGames) {
      await logEvent(tx, { gameId: g.id, phase: null, actor: 'system', type: 'player_merged', payload: { fromPlayerId: from, keepPlayerId: keep } });
    }
    await tx.query('delete from players where id = $1', [from]);
  });
}
