import { strToU8, zipSync } from 'fflate';
import type { Db } from '@/server/db';

/** Columns never exported: they are secrets, not game data. */
const SECRET_COLUMNS = new Set(['seat_token_hash', 'channel_key', 'st_code_hash', 'st_channel_key', 'admin_code_hash']);

/**
 * One CSV cell. RFC 4180 quoting, and a leading ' on text that a spreadsheet would read as a
 * formula (a player could be named "=HYPERLINK(...)").
 */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'number' || typeof v === 'bigint' || typeof v === 'boolean') return String(v);
  let s = typeof v === 'string' ? v : JSON.stringify(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  return [columns, ...rows.map(r => columns.map(c => r[c]))]
    .map(cells => cells.map(csvCell).join(','))
    .join('\r\n') + '\r\n';
}

/** Which rows of each table belong to the export: $1 is the group id, $2 the ended game ids. */
const TABLES: { table: string; where: string }[] = [
  { table: 'groups', where: 'id = $1' },
  { table: 'players', where: 'group_id = $1' },
  { table: 'games', where: 'id = any($2)' },
  { table: 'game_setup', where: 'game_id = any($2)' },
  { table: 'seats', where: 'game_id = any($2)' },
  { table: 'phases', where: 'game_id = any($2)' },
  { table: 'night_prompts', where: 'game_id = any($2)' },
  { table: 'night_actions', where: 'game_id = any($2)' },
  { table: 'status_effects', where: 'game_id = any($2)' },
  { table: 'info_given', where: 'game_id = any($2)' },
  { table: 'role_changes', where: 'game_id = any($2)' },
  { table: 'deaths', where: 'game_id = any($2)' },
  { table: 'nominations', where: 'game_id = any($2)' },
  { table: 'votes', where: 'nomination_id in (select id from nominations where game_id = any($2))' },
  { table: 'day_abilities', where: 'game_id = any($2)' },
  { table: 'suspicion_picks', where: 'game_id = any($2)' },
  { table: 'events', where: 'game_id = any($2)' },
  { table: 'characters', where: 'true' },
  { table: 'scripts', where: 'true' },
  { table: 'script_characters', where: 'true' },
];

/**
 * Every table as CSV, limited to this group and to games that have ended, so a game in
 * progress gives nothing away. Secret columns are left out.
 */
export async function exportGroup(db: Db, groupId: string): Promise<Record<string, string>> {
  const { rows: ended } = await db.query<{ id: string }>(
    `select id from games where group_id = $1 and status = 'ended'`, [groupId]);
  const gameIds = ended.map(g => g.id);
  const files: Record<string, string> = {};
  for (const { table, where } of TABLES) {
    const { rows: cols } = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position`,
      [table]);
    const columns = cols.map(c => c.column_name).filter(c => !SECRET_COLUMNS.has(c));
    const usesGroup = where.includes('$1');
    const usesGames = where.includes('$2');
    // Table and column names come from the fixed list above and the database catalogue, never from input.
    const sql = `select ${columns.map(c => `"${c}"`).join(', ')} from ${table} where ${usesGroup ? where : where.replaceAll('$2', '$1')}`;
    const params = usesGroup && usesGames ? [groupId, gameIds] : usesGroup ? [groupId] : usesGames ? [gameIds] : [];
    const { rows } = await db.query<Record<string, unknown>>(sql, params);
    files[`${table}.csv`] = toCsv(columns, rows);
  }
  files['README.txt'] = EXPORT_README;
  return files;
}

const EXPORT_README = [
  'Clocktower Companion: data export',
  '',
  'One CSV file per database table, for this group only, and only for finished games',
  '(a game still being played is never included). Practice games are included, marked in',
  'games.csv by the is_practice column.',
  '',
  'Format: comma-separated, a header row first, quotes around any cell with a comma, quote',
  'or line break (quotes inside are doubled), empty cells for missing values, times in ISO 8601.',
  'The files are UTF-8: in Excel use Data > From Text/CSV so accented names show correctly.',
  '',
  "Formula guard: text that starts with = + - @, a tab or a carriage return has an apostrophe (') added in front,",
  'so a spreadsheet does not run it as a formula. In Python, strip one leading apostrophe from',
  'such text if you need the raw value.',
  '',
  'Left out on purpose: seat tokens, codes and channel names (they are secrets, not game data).',
  '',
].join('\r\n');

/** The files as one zip. */
export function zipFiles(files: Record<string, string>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
}
