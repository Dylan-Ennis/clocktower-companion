import { strFromU8, unzipSync } from 'fflate';
import { createTestDb } from '@/server/testDb';
import { csvCell, exportGroup, toCsv, zipFiles } from '@/server/export';
import { endGame } from '@/server/endGame';
import { answerExile, callExile, closeExile } from '@/server/exile';
import { createGroup } from '@/server/groups';
import { dawn, openNight } from '@/server/night';
import { startedGame } from '@/server/nightTestKit';
import { createPlayer } from '@/server/players';
import { addTraveller } from '@/server/travellers';
import type { Db } from '@/server/db';

describe('csvCell (Review Focus 3)', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell('plain')).toBe('plain');
  });
  it('stops a name from becoming a spreadsheet formula', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('@me')).toBe("'@me");
    expect(csvCell('-x')).toBe("'-x");
    expect(csvCell('=a,b')).toBe(`"'=a,b"`);
  });
  it('writes numbers, booleans, nulls, dates and JSON plainly', () => {
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(true)).toBe('true');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(new Date('2026-12-02T10:00:00Z'))).toBe('2026-12-02T10:00:00.000Z');
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
    expect(csvCell(['x', 'y'])).toBe('"[""x"",""y""]"');
  });
});

describe('toCsv', () => {
  it('has a header row and CRLF line ends', () => {
    expect(toCsv(['id', 'name'], [{ id: 1, name: 'Ann' }, { id: 2, name: null }])).toBe('id,name\r\n1,Ann\r\n2,\r\n');
  });
});

describe('exportGroup (Review Focus 1)', () => {
  let db: Db;
  beforeEach(async () => { db = await createTestDb(); });

  it('documents Bad Moon Rising fields in the exported README', async () => {
    const { groupId } = await createGroup(db, 'G');
    const files = unzipSync(zipFiles(await exportGroup(db, groupId)));
    const readme = strFromU8(files['README.txt']);
    const terms = ['execution_survived', 'gossip_true', 'moonchild_pick', 'appears_dead', 'prefill_key', 'target_character_id'];
    expect(terms.filter(term => !readme.includes(term)), 'Undocumented Bad Moon Rising fields').toEqual([]);
  });

  it('has every table, only ended games, and no secrets', async () => {
    const done = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp'], { isPractice: false });
    await endGame(db, done.gameId, { winningTeam: 'good', winReason: 'other', notes: 'a, "quoted" note' });
    const running = await startedGame(db, ['washerwoman', 'librarian', 'soldier', 'spy', 'imp'], { groupId: done.groupId, names: ['Q', 'R', 'S', 'T', 'U'] });
    const { groupId: other } = await createGroup(db, 'Other');
    await createPlayer(db, other, 'Zed Other');

    const files = await exportGroup(db, done.groupId);
    expect(Object.keys(files).sort()).toEqual([
      'characters.csv', 'day_abilities.csv', 'deaths.csv', 'events.csv', 'game_setup.csv', 'games.csv', 'groups.csv', 'info_given.csv',
      'night_actions.csv', 'night_prompts.csv', 'nominations.csv', 'phases.csv', 'players.csv', 'role_changes.csv', 'script_characters.csv', 'scripts.csv',
      'seats.csv', 'status_effects.csv', 'suspicion_picks.csv', 'votes.csv', 'README.txt', 'player_games.csv',
      'conversations.csv', 'conversation_members.csv', 'chat_messages.csv',
      'game_characters.csv', 'revivals.csv', 'exiles.csv', 'exile_supports.csv', 'traveller_ability_actions.csv', 'ability_outcomes.csv',
    ].sort());
    expect(files['README.txt']).toMatch(/finished games/);
    expect(files['README.txt']).toMatch(/apostrophe/);
    expect(files['README.txt']).toMatch(/UTF-8/);
    const lines = (f: string) => files[f].trimEnd().split('\r\n');
    expect(lines('seats.csv')).toHaveLength(1 + 5);
    expect(files['seats.csv']).not.toContain(running.gameId);
    expect(files['games.csv']).not.toContain(running.gameId);
    expect(files['games.csv']).toContain('"a, ""quoted"" note"');
    expect(files['players.csv']).not.toContain('Zed Other');
    expect(files['info_given.csv']).not.toMatch(/washerwoman|librarian|spy/);

    const all = Object.values(files).join('\n');
    for (const secret of ['seat_token_hash', 'channel_key', 'st_code_hash', 'st_channel_key', 'admin_code_hash']) {
      expect(all).not.toContain(secret);
    }
    const { rows } = await db.query<{ h: string }>('select seat_token_hash as h from seats');
    for (const r of rows) expect(all).not.toContain(r.h);
  });
});

describe('player_games.csv (one row per player per game, for Tableau)', () => {
  const COLUMNS = [
    'game_number', 'game_id', 'ended_at', 'script', 'player_count', 'is_practice', 'winning_team', 'win_reason', 'final_day',
    'player', 'player_alias', 'seat_number', 'starting_character', 'starting_team', 'starting_alignment', 'starting_edition',
    'final_character', 'final_alignment', 'won', 'survived', 'died_in_phase', 'death_cause',
  ];
  /** The file as objects, one per row, keyed by column name. */
  let db: Db;
  beforeEach(async () => { db = await createTestDb(); });
  const parse = (text: string) => {
    const [header, ...rows] = text.trimEnd().split('\r\n').map(l => l.split(','));
    return { header, rows: rows.map(r => Object.fromEntries(header.map((h, i) => [h, r[i]]))) };
  };

  it('has a row for each player in each finished game, numbered in the order the games ended', async () => {
    const first = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp'], { isPractice: false });
    await endGame(db, first.gameId, { winningTeam: 'good', winReason: 'demon_executed', notes: null });
    const second = await startedGame(db, ['imp', 'chef', 'empath', 'monk', 'poisoner'], { groupId: first.groupId, isPractice: false });
    await endGame(db, second.gameId, { winningTeam: 'evil', winReason: 'final_two', notes: null });
    const running = await startedGame(db, ['washerwoman', 'librarian', 'soldier', 'spy', 'imp'], { groupId: first.groupId, names: ['Q', 'R', 'S', 'T', 'U'] });

    const { header, rows } = parse((await exportGroup(db, first.groupId))['player_games.csv']);
    expect(header).toEqual(COLUMNS);
    expect(rows).toHaveLength(10);
    expect(rows.some(r => r.game_id === running.gameId)).toBe(false);

    const p1 = rows.filter(r => r.player === 'P1');
    expect(p1.map(r => [r.game_number, r.starting_character, r.starting_team, r.winning_team, r.won])).toEqual([
      ['1', 'Chef', 'townsfolk', 'good', 'true'],
      ['2', 'Imp', 'demon', 'evil', 'true'],
    ]);
    const p5 = rows.filter(r => r.player === 'P5');
    expect(p5.map(r => [r.game_number, r.starting_character, r.final_alignment, r.won])).toEqual([
      ['1', 'Imp', 'evil', 'false'],
      ['2', 'Poisoner', 'evil', 'true'],
    ]);
    expect(p1[0]).toMatchObject({ script: 'Trouble Brewing', player_count: '5', is_practice: 'false', win_reason: 'demon_executed', seat_number: '1', survived: 'true' });
  });

  it('gives each player the same "Player N" alias in every game, so it can be shared without names', async () => {
    const first = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp']);
    await endGame(db, first.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    const second = await startedGame(db, ['imp', 'chef', 'empath', 'monk', 'poisoner'], { groupId: first.groupId });
    await endGame(db, second.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });

    const { rows } = parse((await exportGroup(db, first.groupId))['player_games.csv']);
    const aliases = new Map<string, Set<string>>();
    for (const r of rows) aliases.set(r.player, (aliases.get(r.player) ?? new Set()).add(r.player_alias));
    for (const [, set] of aliases) expect(set.size).toBe(1);
    // Numbered in the order people first played (seat 1 of the first game is Player 1); the Storyteller, who never sits, gets none.
    expect(rows.filter(r => r.game_number === '1').map(r => r.player_alias)).toEqual(['Player 1', 'Player 2', 'Player 3', 'Player 4', 'Player 5']);
  });
});

describe('export across scripts (Task 11)', () => {
  it('player_games.csv has starting_edition: tb for dealt seats, empty where nothing was dealt', async () => {
    const db = await createTestDb();
    const g = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp'], { isPractice: false });
    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    // A seat that never got a character (an old or abandoned seat).
    await db.query('update seats set starting_character_id = null, starting_alignment = null where game_id = $1 and seat_number = 5', [g.gameId]);
    const text = (await exportGroup(db, g.groupId))['player_games.csv'];
    const [header, ...rows] = text.trimEnd().split('\r\n').map(l => l.split(','));
    const col = header.indexOf('starting_edition');
    expect(header[col - 1]).toBe('starting_alignment');
    const bySeat = rows.map(r => r[header.indexOf('starting_edition')]);
    expect(bySeat).toEqual(['tb', 'tb', 'tb', 'tb', '']);
  });

  it('carries the exiles of ended games only', async () => {
    const db = await createTestDb();
    const play = async (groupId?: string, names?: string[]) => {
      const g = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp'], { isPractice: false, playMode: 'online', groupId, names });
      await openNight(db, g.gameId);
      await dawn(db, g.gameId);
      const nora = await addTraveller(db, g.gameId, { playerName: `Nora ${g.gameId.slice(0, 4)}`, travellerType: 'thief', alignment: 'good' });
      await callExile(db, g.gameId, nora.seatId, 'st');
      await answerExile(db, g.seatOf('chef'), true);
      return g;
    };
    const done = await play();
    await closeExile(db, done.gameId, false);
    await endGame(db, done.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    const running = await play(done.groupId, ['Q', 'R', 'S', 'T', 'U']);
    const files = await exportGroup(db, done.groupId);
    const lines = (f: string) => files[f].trimEnd().split('\r\n');
    expect(lines('exiles.csv')).toHaveLength(1 + 1);
    expect(files['exiles.csv']).toContain('failed');
    expect(files['exiles.csv']).not.toContain(running.gameId);
    expect(lines('exile_supports.csv')).toHaveLength(1 + 1);
  });

  it('the zip carries game_characters.csv and revivals.csv', async () => {
    const db = await createTestDb();
    const g = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp'], { isPractice: false });
    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    await db.query('insert into game_characters (game_id, character_id, in_pool) values ($1, $2, true) on conflict (game_id, character_id) do update set in_pool = true', [g.gameId, 'chef']);
    const back = unzipSync(zipFiles(await exportGroup(db, g.groupId)));
    expect(Object.keys(back)).toEqual(expect.arrayContaining(['game_characters.csv', 'revivals.csv']));
    expect(strFromU8(back['game_characters.csv'])).toMatch(/^game_id,character_id,in_pool\r\n/);
    expect(strFromU8(back['game_characters.csv'])).toContain(`${g.gameId},chef,true`);
    expect(strFromU8(back['revivals.csv']).split('\r\n')[0]).toContain('source_character_id');
    expect(strFromU8(back['README.txt'])).toMatch(/starting_edition/);
  });
});

describe('an old game exports as before (Review Focus 2)', () => {
  it('player_games.csv shows an old-shaped game, and game_characters.csv has no rows for it', async () => {
    const db = await createTestDb();
    const { groupId } = await createGroup(db, 'Old group');
    const one = async (sql: string, p: unknown[]) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
    const st = await one(`insert into players (group_id, display_name, name_key) values ($1, 'ST', 'st') returning id`, [groupId]);
    const ids: string[] = [];
    for (let i = 1; i <= 5; i++) ids.push(await one(`insert into players (group_id, display_name, name_key) values ($1, $2, $3) returning id`, [groupId, `O${i}`, `o${i}`]));
    // Only the columns the old code wrote: every new column stays null.
    const gameId = await one(
      `insert into games (group_id, room_code, st_code_hash, script_id, player_count, storyteller_player_id, status, winning_team, win_reason, final_day, is_practice, ended_at)
       values ($1, 'OLDG', 'h', 'trouble-brewing', 5, $2, 'ended', 'good', 'demon_executed', 3, false, now()) returning id`, [groupId, st]);
    const dealt = ['chef', 'empath', 'monk', 'poisoner', 'imp'];
    const sides = ['good', 'good', 'good', 'evil', 'evil'];
    for (let i = 0; i < 5; i++) {
      await db.query(
        `insert into seats (game_id, player_id, seat_number, seat_token_hash, channel_key, starting_character_id, starting_alignment, final_character_id, final_alignment, survived)
         values ($1, $2, $3, $4, $5, $6, $7, $6, $7, true)`,
        [gameId, ids[i], i + 1, `th${i}`, `ck${i}`, dealt[i], sides[i]]);
    }

    const files = await exportGroup(db, groupId);
    const [header, ...rows] = files['player_games.csv'].trimEnd().split('\r\n').map(l => l.split(','));
    const cell = (r: string[], c: string) => r[header.indexOf(c)];
    expect(rows).toHaveLength(5);
    expect(rows.map(r => [cell(r, 'seat_number'), cell(r, 'starting_character'), cell(r, 'starting_team'), cell(r, 'final_alignment'), cell(r, 'won'), cell(r, 'survived')])).toEqual([
      ['1', 'Chef', 'townsfolk', 'good', 'true', 'true'],
      ['2', 'Empath', 'townsfolk', 'good', 'true', 'true'],
      ['3', 'Monk', 'townsfolk', 'good', 'true', 'true'],
      ['4', 'Poisoner', 'minion', 'evil', 'false', 'true'],
      ['5', 'Imp', 'demon', 'evil', 'false', 'true'],
    ]);
    expect(rows.every(r => cell(r, 'script') === 'Trouble Brewing' && cell(r, 'game_number') === '1' && cell(r, 'player_count') === '5')).toBe(true);
    expect(rows.map(r => cell(r, 'starting_edition'))).toEqual(['tb', 'tb', 'tb', 'tb', 'tb']);
    expect(files['game_characters.csv'].trimEnd().split('\r\n')).toHaveLength(1);
    expect(files['game_characters.csv']).not.toContain(gameId);
  });
});

describe('export coverage (review)', () => {
  it('exports every game-data table and keeps private setup drafts out of the ZIP', async () => {
    const db = await createTestDb();
    const { groupId } = await createGroup(db, 'G');
    const files = await exportGroup(db, groupId);
    // Setup drafts hold private lobby assignments and are discarded when a game starts.
    const { rows } = await db.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> 'game_setup_drafts'`);
    const derivedFiles = new Set(['player_games.csv', 'ability_outcomes.csv']);
    expect(Object.keys(files).filter(f => f.endsWith('.csv') && !derivedFiles.has(f)).sort()).toEqual(rows.map(r => `${r.table_name}.csv`).sort());
  });

  it('never exports a column that looks secret', async () => {
    const db = await createTestDb();
    const { groupId } = await createGroup(db, 'G');
    const files = await exportGroup(db, groupId);
    const safe = new Set(['group_code', 'room_code', 'name_key', 'prefill_key']);
    for (const [name, text] of Object.entries(files).filter(([f]) => f.endsWith('.csv'))) {
      const header = text.split('\r\n')[0].split(',');
      const risky = header.filter(c => /hash|key|token|code/.test(c) && !safe.has(c));
      expect({ name, risky }).toEqual({ name, risky: [] });
    }
  });
});

describe('zipFiles', () => {
  it('unzips to the same files', () => {
    const zipped = zipFiles({ 'a.csv': 'x,y\r\n1,é\r\n', 'b.csv': '' });
    const back = unzipSync(zipped);
    expect(Object.keys(back).sort()).toEqual(['a.csv', 'b.csv']);
    expect(strFromU8(back['a.csv'])).toBe('x,y\r\n1,é\r\n');
  });
});
