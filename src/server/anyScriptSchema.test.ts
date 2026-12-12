import { PGlite } from '@electric-sql/pglite';
import { createTestDb } from '@/server/testDb';
import { applyMigrations } from '@/server/db';
import type { Db } from '@/server/db';

const newColumns: [string, string][] = [
  ['game_characters', 'game_id'], ['game_characters', 'character_id'], ['game_characters', 'in_pool'],
  ['revivals', 'id'], ['revivals', 'game_id'], ['revivals', 'phase'], ['revivals', 'player_id'],
  ['revivals', 'source_character_id'], ['revivals', 'step_action_id'],
  ['game_setup', 'outsider_shift'],
  ['deaths', 'source_character_id'], ['deaths', 'step_action_id'],
  ['status_effects', 'source_character_id'], ['status_effects', 'ends_phase'], ['status_effects', 'step_action_id'],
  ['role_changes', 'source_character_id'], ['role_changes', 'step_action_id'],
  ['night_actions', 'blocked_by_character_id'],
];

const newValues: [string, string[]][] = [
  ['death_cause', ['ability']],
  ['effect', ['safe', 'appears_dead', 'grandchild', 'used', 'exorcised']],
  ['role_change_cause', ['ability']],
  ['night_outcome', ['blocked', 'exorcised', 'no_action']],
  ['info_type', ['characters', 'players']],
  ['win_reason', ['mastermind_good_executed', 'mastermind_evil_executed', 'mastermind_no_execution']],
];

describe('any-script schema', () => {
  let db: Db;
  beforeAll(async () => {
    db = await createTestDb();
  });

  it.each(newColumns)('has %s.%s', async (table, column) => {
    const { rows } = await db.query('select 1 from information_schema.columns where table_name = $1 and column_name = $2', [table, column]);
    expect(rows).toHaveLength(1);
  });

  it.each(newValues)('has the new %s values', async (type, values) => {
    const { rows } = await db.query<{ v: string }>(`select unnest(enum_range(null::${type}))::text as v`);
    expect(rows.map(r => r.v)).toEqual(expect.arrayContaining(values));
  });

  it('back-fills sources, the outsider shift and the character pool for existing games', async () => {
    const pg = new PGlite();
    await applyMigrations(pg, { upTo: '20261208000001' });
    const { rows: [g] } = await pg.query<{ id: string }>(`insert into groups (name, group_code, admin_code_hash) values ('G', 'GC', 'x') returning id`);
    const { rows: [p] } = await pg.query<{ id: string }>(`insert into players (group_id, display_name, name_key) values ($1, 'A', 'a') returning id`, [g.id]);
    const { rows: [game] } = await pg.query<{ id: string }>(
      `insert into games (group_id, room_code, st_code_hash, script_id, player_count) values ($1, 'ROOM', 'x', 'trouble-brewing', 7) returning id`, [g.id]);
    await pg.query(`insert into game_setup (game_id, baron_in_play) values ($1, true)`, [game.id]);
    for (const cause of ['demon_kill', 'slayer_shot', 'virgin_trigger', 'starpass_self_kill']) {
      await pg.query(`insert into deaths (game_id, phase, player_id, cause) values ($1, 'N2', $2, $3)`, [game.id, p.id, cause]);
    }
    await applyMigrations(pg);

    const { rows: deaths } = await pg.query<{ cause: string; source_character_id: string }>('select cause::text, source_character_id from deaths');
    const bySource = Object.fromEntries(deaths.map(d => [d.cause, d.source_character_id]));
    expect(bySource).toEqual({ demon_kill: 'imp', slayer_shot: 'slayer', virgin_trigger: 'virgin', starpass_self_kill: 'imp' });

    const { rows: [setup] } = await pg.query<{ outsider_shift: number }>('select outsider_shift from game_setup where game_id = $1', [game.id]);
    expect(setup.outsider_shift).toBe(2);

    const { rows: [expected] } = await pg.query<{ n: number }>(`select count(*)::int as n from script_characters where script_id = 'trouble-brewing'`);
    const { rows: pool } = await pg.query<{ in_pool: boolean | null }>('select in_pool from game_characters where game_id = $1', [game.id]);
    expect(pool).toHaveLength(expected.n);
    expect(expected.n).toBeGreaterThan(0);
    expect(pool.every(r => r.in_pool === null)).toBe(true);
  });
});
