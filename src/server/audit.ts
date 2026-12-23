import type { Db } from '@/server/db';
import { PLAYER_REFERENCES } from '@/server/merge';

/**
 * Checks one game for players referenced by its rows but not seated in it. The server is what
 * keeps this true (a database trigger can't, since the unseated Storyteller is a valid
 * reference); tests and the smoke run call this after full games. Empty means all is well.
 */
export async function auditGame(db: Db, gameId: string): Promise<string[]> {
  const problems: string[] = [];
  for (const { table, column } of PLAYER_REFERENCES) {
    if (table === 'seats' || (table === 'games' && column === 'storyteller_player_id')) continue;
    // Table and column names come from the fixed list, never from input.
    const scope = table === 'votes'
      ? `nomination_id in (select id from nominations where game_id = $1)`
      : table === 'conversation_members'
        ? `conversation_id in (select id from conversations where game_id = $1)`
        : table === 'exile_supports'
          ? `exile_id in (select id from exiles where game_id = $1)`
          : table === 'games' ? 'id = $1' : 'game_id = $1';
    const { rows } = await db.query<{ player: string }>(
      `select distinct ${column} as player from ${table}
       where ${scope} and ${column} is not null
         and ${column} not in (select player_id from seats where game_id = $1)`,
      [gameId]);
    for (const r of rows) problems.push(`${table}.${column}: ${r.player} is not seated in this game`);
  }
  return problems;
}
