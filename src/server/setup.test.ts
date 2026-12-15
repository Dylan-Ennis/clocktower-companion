import { createTestDb } from '@/server/testDb';
import { createGroup } from '@/server/groups';
import { createGame, joinGame, listSeats } from '@/server/games';
import { saveSetup, startGame, resendRole } from '@/server/setup';
import type { SetupInput } from '@/lib/rules/validateSetup';
import type { Db } from '@/server/db';
import { charactersForScript } from '@/lib/characters';

let db: Db;
let gameId: string;
let seatIds: string[];

beforeEach(async () => {
  db = await createTestDb();
  const { groupId } = await createGroup(db, 'G');
  const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 7, storyteller: { newName: 'ST' }, isPractice: false });
  gameId = g.gameId;
  for (const n of ['A', 'B', 'C', 'D', 'E', 'F', 'G']) await joinGame(db, { roomCode: g.roomCode, player: { newName: n } });
  seatIds = (await listSeats(db, gameId)).map(s => s.id);
});

const errOf = async (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; details?: string[] }) => e);

// Baron game with a Drunk: 3 TF + 2 OS (drunk, saint) + baron + imp
const setupInput = (): SetupInput => ({
  assignments: ['washerwoman', 'fortuneteller', 'empath', 'drunk', 'saint', 'baron', 'imp']
    .map((characterId, i) => ({ seatId: seatIds[i], characterId })),
  drunkShownCharacterId: 'monk',
  bluffs: ['chef', 'mayor', 'soldier'],
  redHerringSeatId: seatIds[0],
});

describe('saveSetup', () => {
  it('an invalid setup saves nothing', async () => {
    const e = await errOf(saveSetup(db, gameId, { ...setupInput(), bluffs: [] }));
    expect(e?.code).toBe('INVALID_SETUP');
    expect(e?.details).toContain('Pick 3 different Demon bluffs');
    expect((await db.query('select 1 from seats where starting_character_id is not null')).rows).toHaveLength(0);
    expect((await db.query('select 1 from game_setup')).rows).toHaveLength(0);
  });
  it('a valid setup assigns characters, alignments and setup details', async () => {
    await saveSetup(db, gameId, setupInput());
    const { rows } = await db.query<{ starting_character_id: string; current_alignment: string; drunk_shown_character_id: string | null }>(
      'select starting_character_id, current_alignment, drunk_shown_character_id from seats order by seat_number');
    expect(rows.map(r => r.current_alignment)).toEqual(['good', 'good', 'good', 'good', 'good', 'evil', 'evil']);
    expect(rows[3]).toMatchObject({ starting_character_id: 'drunk', drunk_shown_character_id: 'monk' });
    const { rows: [gs] } = await db.query<Record<string, unknown>>('select * from game_setup');
    expect(gs).toMatchObject({ demon_bluff_1: 'chef', baron_in_play: true, drunk_shown_character_id: 'monk' });
    const { rows: [game] } = await db.query<Record<string, unknown>>('select status, townsfolk_count, outsider_count from games');
    expect(game).toEqual({ status: 'setup', townsfolk_count: 3, outsider_count: 2 });
  });
  it('setup can be saved again before the start', async () => {
    await saveSetup(db, gameId, setupInput());
    await expect(saveSetup(db, gameId, setupInput())).resolves.toBeUndefined();
  });
});

describe('startGame', () => {
  it('creates one released role card per seat, with the Drunk shown their Townsfolk', async () => {
    await saveSetup(db, gameId, setupInput());
    await startGame(db, gameId);
    const { rows } = await db.query<{ info_type: string; shown_character_id: string; info_is_true: string; phase: string; released_at: string | null }>(
      `select i.info_type, i.shown_character_id, i.info_is_true, i.phase, i.released_at
       from info_given i join seats s on s.player_id = i.player_id and s.game_id = i.game_id
       where i.info_type = 'role' order by s.seat_number`);
    expect(rows).toHaveLength(7);
    // 7 players: the Minion's and the Demon's team info go out with their roles.
    const { rows: team } = await db.query<{ info_type: string; released_at: string | null }>(
      `select info_type, released_at from info_given where info_type in ('minion_info', 'demon_info') order by info_type`);
    expect(team.map(t => t.info_type).sort()).toEqual(['demon_info', 'minion_info']);
    expect(team.every(t => t.released_at !== null)).toBe(true);
    expect(rows.every(r => r.info_type === 'role' && r.phase === 'N1' && r.released_at !== null)).toBe(true);
    expect(rows[3]).toMatchObject({ shown_character_id: 'monk', info_is_true: 'false' });
    expect(rows[0]).toMatchObject({ shown_character_id: 'washerwoman', info_is_true: 'true' });
    const { rows: [game] } = await db.query<Record<string, unknown>>('select status, current_phase from games');
    expect(game).toEqual({ status: 'in_progress', current_phase: 'N1' });
    expect((await db.query('select * from phases')).rows).toHaveLength(1);
  });
  it('cannot start twice, or before setup', async () => {
    expect((await errOf(startGame(db, gameId)))?.code).toBe('INVALID_STATE');
    await saveSetup(db, gameId, setupInput());
    await startGame(db, gameId);
    expect((await errOf(startGame(db, gameId)))?.code).toBe('INVALID_STATE');
    expect((await errOf(saveSetup(db, gameId, setupInput())))?.code).toBe('INVALID_STATE');
  });
  it('resendRole adds a released reminder', async () => {
    await saveSetup(db, gameId, setupInput());
    await startGame(db, gameId);
    await resendRole(db, gameId, seatIds[3]);
    const { rows } = await db.query<{ info_type: string; shown_character_id: string }>(
      `select info_type, shown_character_id from info_given where info_type = 'role_reminder'`);
    expect(rows).toEqual([{ info_type: 'role_reminder', shown_character_id: 'monk' }]);
  });
});

describe('red herring without a Fortune Teller', () => {
  it('is not saved', async () => {
    const noFt = setupInput();
    noFt.assignments[1].characterId = 'investigator';
    await saveSetup(db, gameId, { ...noFt, redHerringSeatId: seatIds[6] });
    const { rows: [gs] } = await db.query<{ red_herring_player_id: string | null }>('select red_herring_player_id from game_setup');
    expect(gs.red_herring_player_id).toBeNull();
  });
});

describe('the pool and the Outsider shift', () => {
  it('a pool writes one game_characters row per character of the script, and the Baron\'s shift', async () => {
    const pool = ['washerwoman', 'fortuneteller', 'empath', 'monk', 'chef', 'drunk', 'saint', 'butler', 'baron', 'poisoner', 'imp'];
    await saveSetup(db, gameId, { ...setupInput(), pool });
    const { rows } = await db.query<{ character_id: string; in_pool: boolean | null }>(
      'select character_id, in_pool from game_characters where game_id = $1 order by character_id', [gameId]);
    const all = charactersForScript('trouble-brewing').map(c => c.id);
    expect(rows.map(r => r.character_id)).toEqual([...all].sort());
    for (const r of rows) expect(r.in_pool).toBe(pool.includes(r.character_id));
    const { rows: [gs] } = await db.query<{ outsider_shift: number | null }>('select outsider_shift from game_setup');
    expect(gs.outsider_shift).toBe(2);
  });
  it('without a pool the rows say nothing about it, and saving again updates them', async () => {
    await saveSetup(db, gameId, { ...setupInput(), pool: ['imp'] });
    await saveSetup(db, gameId, setupInput());
    const { rows } = await db.query<{ in_pool: boolean | null }>('select in_pool from game_characters where game_id = $1', [gameId]);
    expect(rows).toHaveLength(charactersForScript('trouble-brewing').length);
    expect(rows.every(r => r.in_pool === null)).toBe(true);
  });
  it('no Baron: an Outsider shift of 0', async () => {
    const noBaron = setupInput();
    // 7 players without the Baron: 5 Townsfolk, 0 Outsiders, 1 Minion, 1 Demon.
    noBaron.assignments = ['washerwoman', 'fortuneteller', 'empath', 'monk', 'investigator', 'poisoner', 'imp']
      .map((characterId, i) => ({ seatId: seatIds[i], characterId }));
    await saveSetup(db, gameId, { ...noBaron, drunkShownCharacterId: null });
    const { rows: [gs] } = await db.query<{ outsider_shift: number | null; baron_in_play: boolean }>('select outsider_shift, baron_in_play from game_setup');
    expect(gs).toEqual({ outsider_shift: 0, baron_in_play: false });
  });
});

describe('the Outsider shift is only saved when it happened', () => {
  it('3 players with the Baron: no shift fits, so it is saved as unknown (null)', async () => {
    const { groupId } = await createGroup(db, 'Small');
    const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 3, storyteller: { newName: 'ST' }, isPractice: true });
    for (const n of ['A', 'B', 'C']) await joinGame(db, { roomCode: g.roomCode, player: { newName: n } });
    const seats = (await listSeats(db, g.gameId)).map(s => s.id);
    await saveSetup(db, g.gameId, {
      assignments: ['washerwoman', 'baron', 'imp'].map((characterId, i) => ({ seatId: seats[i], characterId })),
      drunkShownCharacterId: null,
      bluffs: ['chef', 'mayor', 'soldier'],
      redHerringSeatId: null,
    });
    const { rows: [gs] } = await db.query<{ outsider_shift: number | null; baron_in_play: boolean }>(
      'select outsider_shift, baron_in_play from game_setup where game_id = $1', [g.gameId]);
    expect(gs).toEqual({ outsider_shift: null, baron_in_play: true });
  });
  it('7 players with the Baron: still a shift of 2', async () => {
    await saveSetup(db, gameId, setupInput());
    const { rows: [gs] } = await db.query<{ outsider_shift: number | null; baron_in_play: boolean }>(
      'select outsider_shift, baron_in_play from game_setup where game_id = $1', [gameId]);
    expect(gs).toEqual({ outsider_shift: 2, baron_in_play: true });
  });
  it('3–4 player game with no Outsider shifter saves outsider_shift 0', async () => {
    const { groupId } = await createGroup(db, 'Small');
    const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 3, storyteller: { newName: 'ST' }, isPractice: true });
    for (const n of ['A', 'B', 'C']) await joinGame(db, { roomCode: g.roomCode, player: { newName: n } });
    const seats = (await listSeats(db, g.gameId)).map(s => s.id);
    await saveSetup(db, g.gameId, {
      assignments: ['washerwoman', 'poisoner', 'imp'].map((characterId, i) => ({ seatId: seats[i], characterId })),
      drunkShownCharacterId: null,
      bluffs: ['chef', 'mayor', 'soldier'],
      redHerringSeatId: null,
    });
    const { rows: [gs] } = await db.query<{ outsider_shift: number | null; baron_in_play: boolean }>(
      'select outsider_shift, baron_in_play from game_setup where game_id = $1', [g.gameId]);
    expect(gs).toEqual({ outsider_shift: 0, baron_in_play: false });
  });
});
