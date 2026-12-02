import { strFromU8, unzipSync } from 'fflate';
import { createTestDb } from '@/server/testDb';
import { csvCell, exportGroup, toCsv, zipFiles } from '@/server/export';
import { endGame } from '@/server/endGame';
import { createGroup } from '@/server/groups';
import { startedGame } from '@/server/nightTestKit';
import { createPlayer } from '@/server/players';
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
      'seats.csv', 'status_effects.csv', 'suspicion_picks.csv', 'votes.csv', 'README.txt',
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

describe('export coverage (review)', () => {
  it('has a file for every table in the database', async () => {
    const db = await createTestDb();
    const { groupId } = await createGroup(db, 'G');
    const files = await exportGroup(db, groupId);
    const { rows } = await db.query<{ table_name: string }>(
      `select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`);
    expect(Object.keys(files).filter(f => f.endsWith('.csv')).sort()).toEqual(rows.map(r => `${r.table_name}.csv`).sort());
  });

  it('never exports a column that looks secret', async () => {
    const db = await createTestDb();
    const { groupId } = await createGroup(db, 'G');
    const files = await exportGroup(db, groupId);
    const safe = new Set(['group_code', 'room_code', 'name_key']);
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
