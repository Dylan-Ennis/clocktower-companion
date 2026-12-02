import type { Db } from '@/server/db';
import { cleanName } from '@/server/codes';
import { AppError } from '@/server/errors';
import { isUniqueViolation, isUuid } from '@/server/sql';

export interface PlayerSummary {
  id: string;
  displayName: string;
}

type Row = { id: string; display_name: string };
const toSummary = (r: Row): PlayerSummary => ({ id: r.id, displayName: r.display_name });

export async function suggestPlayers(db: Db, groupId: string, query: string): Promise<PlayerSummary[]> {
  const q = query.trim().replace(/\s+/g, ' ').toLowerCase();
  const { rows } = await db.query<Row>(
    `select id, display_name from players
     where group_id = $1 and ($2 = '' or strpos(name_key, $2) > 0)
     order by name_key limit 50`,
    [groupId, q],
  );
  return rows.map(toSummary);
}

export async function createPlayer(db: Db, groupId: string, displayName: string): Promise<PlayerSummary> {
  const name = cleanName(displayName);
  try {
    const { rows: [row] } = await db.query<Row>(
      'insert into players (group_id, display_name, name_key) values ($1, $2, $3) returning id, display_name',
      [groupId, name, name.toLowerCase()],
    );
    return toSummary(row);
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError('NAME_TAKEN', 'That name is taken. If it is you, pick it from the list.');
    }
    throw err;
  }
}

export async function getPlayer(db: Db, groupId: string, playerId: string): Promise<PlayerSummary> {
  if (!isUuid(playerId)) throw new AppError('PLAYER_GONE', "That name isn't in this group any more");
  const { rows } = await db.query<Row>('select id, display_name from players where id = $1 and group_id = $2', [
    playerId,
    groupId,
  ]);
  if (!rows[0]) throw new AppError('PLAYER_GONE', "That name isn't in this group any more");
  return toSummary(rows[0]);
}
