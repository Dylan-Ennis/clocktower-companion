import { readFileSync } from 'node:fs';
import path from 'node:path';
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

  describe('part 2 back-fill (20261213000002)', () => {
    let pg: PGlite;
    let groupId: string;
    const player = async (name: string) => (await pg.query<{ id: string }>(
      `insert into players (group_id, display_name, name_key) values ($1, $2, $3) returning id`, [groupId, name, name.toLowerCase()])).rows[0].id;
    let rooms = 0;
    const game = async (playerCount: number, baronInPlay: boolean) => {
      const { rows: [row] } = await pg.query<{ id: string }>(
        `insert into games (group_id, room_code, st_code_hash, script_id, player_count) values ($1, $3, 'x', 'trouble-brewing', $2) returning id`,
        [groupId, playerCount, `ROOM${++rooms}`]);
      await pg.query(`insert into game_setup (game_id, baron_in_play) values ($1, $2)`, [row.id, baronInPlay]);
      return row.id;
    };

    const database = async (upTo: string) => {
      pg = new PGlite();
      await applyMigrations(pg, { upTo });
      groupId = (await pg.query<{ id: string }>(`insert into groups (name, group_code, admin_code_hash) values ('G', 'GC', 'x') returning id`)).rows[0].id;
    };

    it('fills role change and status effect sources of old rows, and leaves set or sourceless ones alone', async () => {
      // Part 1 has run (the source columns exist); these rows were then written without sources.
      await database('20261213000001');
      const gameId = await game(7, true);
      const [a, b] = [await player('A'), await player('B')];
      const roleChange = (cause: string, source: string | null) => pg.query<{ id: string }>(
        `insert into role_changes (game_id, phase, player_id, cause, source_character_id) values ($1, 'N2', $2, $3, $4) returning id`,
        [gameId, a, cause, source]);
      const effect = (kind: string, sourcePlayer: string | null, source: string | null) => pg.query<{ id: string }>(
        `insert into status_effects (game_id, phase, player_id, effect, source_player_id, source_character_id) values ($1, 'N1', $2, $3, $4, $5) returning id`,
        [gameId, a, kind, sourcePlayer, source]);
      const ids = {
        starpass: (await roleChange('starpass', null)).rows[0].id,
        scarlet: (await roleChange('scarlet_woman', null)).rows[0].id,
        other: (await roleChange('other', null)).rows[0].id,
        starpassSet: (await roleChange('starpass', 'baron')).rows[0].id,
        poisoned: (await effect('poisoned', b, null)).rows[0].id,
        protected: (await effect('protected', b, null)).rows[0].id,
        master: (await effect('master', b, null)).rows[0].id,
        stPoisoned: (await effect('poisoned', null, null)).rows[0].id,
        redHerring: (await effect('red_herring', b, null)).rows[0].id,
        poisonedSet: (await effect('poisoned', b, 'spy')).rows[0].id,
      };
      await applyMigrations(pg);

      const sources = async () => {
        const { rows } = await pg.query<{ id: string; source_character_id: string | null }>(
          `select id, source_character_id from role_changes union all select id, source_character_id from status_effects`);
        const byId = new Map(rows.map(r => [r.id, r.source_character_id]));
        return Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, byId.get(id)]));
      };
      const expected = {
        starpass: 'imp', scarlet: 'scarletwoman', other: null, starpassSet: 'baron',
        poisoned: 'poisoner', protected: 'monk', master: 'butler', stPoisoned: null, redHerring: null, poisonedSet: 'spy',
      };
      expect(await sources()).toEqual(expected);

      // Running it again changes nothing.
      await pg.exec(readFileSync(path.join(process.cwd(), 'supabase', 'migrations', '20261213000002_any_script_backfill.sql'), 'utf8'));
      expect(await sources()).toEqual(expected);
    });

    it('empties the Outsider shift of 3–4 player Baron games only', async () => {
      // Games saved before the any-script migrations; part 1 then gives every one a shift.
      await database('20261208000001');
      const games = { small: await game(3, true), four: await game(4, true), smallNoBaron: await game(4, false), seven: await game(7, true), sevenNoBaron: await game(7, false) };
      await applyMigrations(pg);
      const { rows } = await pg.query<{ game_id: string; outsider_shift: number | null }>('select game_id, outsider_shift from game_setup');
      const shift = new Map(rows.map(r => [r.game_id, r.outsider_shift]));
      expect(Object.fromEntries(Object.entries(games).map(([k, id]) => [k, shift.get(id)])))
        .toEqual({ small: null, four: null, smallNoBaron: 0, seven: 2, sevenNoBaron: 0 });
    });
  });
});
