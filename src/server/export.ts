import { strToU8, zipSync } from 'fflate';
import type { Db } from '@/server/db';
import { ABILITY_OUTCOME_COLUMNS, abilityOutcomeRows } from '@/server/abilityOutcomes';

/** Columns never exported: they are secrets, not game data. */
const SECRET_COLUMNS = new Set(['seat_token_hash', 'channel_key', 'st_code_hash', 'st_channel_key', 'table_channel_key', 'admin_code_hash']);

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
  { table: 'game_characters', where: 'game_id = any($2)' },
  { table: 'revivals', where: 'game_id = any($2)' },
  { table: 'nominations', where: 'game_id = any($2)' },
  { table: 'votes', where: 'nomination_id in (select id from nominations where game_id = any($2))' },
  { table: 'exiles', where: 'game_id = any($2)' },
  { table: 'exile_supports', where: 'exile_id in (select id from exiles where game_id = any($2))' },
  { table: 'traveller_ability_actions', where: 'game_id = any($2)' },
  { table: 'day_abilities', where: 'game_id = any($2)' },
  { table: 'suspicion_picks', where: 'game_id = any($2)' },
  { table: 'events', where: 'game_id = any($2)' },
  // Chat, private chats included: only for games that have ended, like everything here.
  { table: 'conversations', where: 'game_id = any($2)' },
  { table: 'conversation_members', where: 'conversation_id in (select id from conversations where game_id = any($2))' },
  { table: 'chat_messages', where: 'game_id = any($2)' },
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
    const select = columns.map(c => `"${c}"`);
    if (table === 'night_actions') {
      // All turns export the night in the same column.
      const phase = columns.indexOf('phase');
      const repeatPhase = columns.indexOf('repeat_phase');
      const afterSwapPhase = columns.indexOf('after_swap_phase');
      select[phase] = 'coalesce(phase, repeat_phase, after_swap_phase) as phase';
      columns[repeatPhase] = 'ability_repeat';
      select[repeatPhase] = 'repeat_phase is not null as ability_repeat';
      columns[afterSwapPhase] = 'after_swap';
      select[afterSwapPhase] = 'after_swap_phase is not null as after_swap';
    }
    const sql = `select ${select.join(', ')} from ${table} where ${usesGroup ? where : where.replaceAll('$2', '$1')}`;
    const params = usesGroup && usesGames ? [groupId, gameIds] : usesGroup ? [groupId] : usesGames ? [gameIds] : [];
    const { rows } = await db.query<Record<string, unknown>>(sql, params);
    files[`${table}.csv`] = toCsv(columns, rows);
  }
  files['player_games.csv'] = await playerGamesCsv(db, groupId);
  files['ability_outcomes.csv'] = toCsv(ABILITY_OUTCOME_COLUMNS, await abilityOutcomeRows(db, gameIds));
  files['README.txt'] = EXPORT_README;
  return files;
}

const PLAYER_GAMES_COLUMNS = [
  'game_number', 'game_id', 'ended_at', 'script', 'player_count', 'is_practice', 'winning_team', 'win_reason', 'final_day',
  'player', 'player_alias', 'seat_number', 'starting_character', 'starting_team', 'starting_alignment', 'starting_edition',
  'final_character', 'final_alignment', 'won', 'survived', 'died_in_phase', 'death_cause',
];

/**
 * One row per player per finished game, already joined, for tools like Tableau that work best
 * with a single flat table. Games are numbered in the order they ended. Each player also gets a
 * stable alias ("Player 3"), the same in every game, for sharing results without real names.
 */
async function playerGamesCsv(db: Db, groupId: string): Promise<string> {
  const { rows } = await db.query<Record<string, unknown>>(
    `with ended as (
       select g.*, (row_number() over (order by g.ended_at, g.created_at, g.id))::int as game_number
       from games g where g.group_id = $1 and g.status = 'ended'
     ), first_seat as (
       -- Each player's first seat in a finished game: aliases count up in the order people first played.
       select distinct on (s.player_id) s.player_id, e.game_number, s.seat_number
       from seats s join ended e on e.id = s.game_id
       order by s.player_id, e.game_number, s.seat_number
     ), aliases as (
       select player_id as id, 'Player ' || row_number() over (order by game_number, seat_number) as alias from first_seat
     )
     select e.game_number, e.id as game_id, e.ended_at, sc.name as script, e.player_count, e.is_practice,
            e.winning_team, e.win_reason, e.final_day,
            p.display_name as player, a.alias as player_alias, s.seat_number,
            c0.name as starting_character, c0.team as starting_team, s.starting_alignment, c0.edition as starting_edition,
            cf.name as final_character, s.final_alignment,
            (s.final_alignment::text = e.winning_team::text) as won, s.survived, s.died_in_phase, s.death_cause
     from seats s
     join ended e on e.id = s.game_id
     join players p on p.id = s.player_id
     join aliases a on a.id = p.id
     join scripts sc on sc.id = e.script_id
     left join characters c0 on c0.id = s.starting_character_id
     left join characters cf on cf.id = s.final_character_id
     order by e.game_number, s.seat_number`,
    [groupId]);
  return toCsv(PLAYER_GAMES_COLUMNS, rows);
}

const EXPORT_README = [
  'Clocktower Companion: data export',
  '',
  'One CSV file per database table, for this group only, and only for finished games',
  '(a game still being played is never included). Practice games are included, marked in',
  'games.csv by the is_practice column.',
  '',
  'ability_outcomes.csv reports ability choices and outcomes for each finished Trouble Brewing game.',
  'A Monk protection is counted when it took effect. A blocked kill uses the recorded Imp outcome.',
  'Slayer shots by players with another starting role have their own column.',
  'Poisoned actions disabled counts failed night actions on seats poisoned by the Poisoner that night.',
  '',
  'player_games.csv is the easy one to start with (for Tableau, Excel or Python): one row per player',
  'per finished game, already joined: the game (numbered in the order games ended), the player, their',
  'starting and final character, team and alignment, the edition of the starting character',
  '(starting_edition: tb, bmr or snv, empty if none was dealt), and whether they won and survived.',
  'game_characters.csv lists which characters were in each game\'s pool, and revivals.csv who was',
  'brought back to life; source_character_id columns say whose ability caused a row.',
  'player_alias ("Player 3") is the same person in every game: use it instead of player to share',
  'results without real names.',
  '',
  'Reading Bad Moon Rising games',
  'In day_abilities.csv, execution_survived names the executed player and the character that',
  'saved them. gossip_true, gossip_false and gossip_unsure record the Storyteller\'s judgment.',
  'moonchild_pick records whom the Moonchild chose after dying.',
  '',
  'In night_actions.csv, target_3_id holds a third player pick and target_character_id holds',
  'the character picked. prefill_key saves the app\'s suggestion at confirmation so the app can',
  'flag a step whose suggestion has changed. A step_action_id links back to night_actions.csv.',
  'The after_swap flag marks a new Demon’s choice on the night of a character swap.',
  'In info_given.csv, shown_player_ids and shown_character_ids give the full lists where saved.',
  '',
  'For a death with cause ability, source_character_id names the character responsible and',
  'caused_by_player_id identifies the player when known.',
  'A Zombuul\'s apparent death has a deaths.csv row and an appears_dead effect for the same game,',
  'player, phase and step_action_id (two empty step IDs also match). The earliest matching death',
  'by created_at, then id, left the player alive. The exported is_alive and survived columns',
  'describe the end of the game.',
  '',
  'In status_effects.csv, ends_phase gives the last phase in a timed effect\'s window.',
  'Find the used effect with mastermind in source_character_id. Its ends_phase gives the extra day.',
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
