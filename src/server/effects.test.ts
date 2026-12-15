import type { EffectKind } from '@/lib/characters/abilities/types';
import { daySeats } from '@/server/day';
import type { Db } from '@/server/db';
import { loadActiveEffects } from '@/server/effects';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { createTestDb } from '@/server/testDb';

let db: Db;
let g: StartedGame;

beforeEach(async () => {
  db = await createTestDb();
  g = await startedGame(db, ['washerwoman', 'empath', 'chef', 'poisoner', 'imp']);
});

const write = (row: { phase: string; on: string; effect: EffectKind; ends?: string; by?: string; character?: string }) =>
  db.query(
    `insert into status_effects (game_id, phase, player_id, effect, ends_phase, source_player_id, source_character_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [g.gameId, row.phase, g.seatOf(row.on).playerId, row.effect, row.ends ?? null,
      row.by ? g.seatOf(row.by).playerId : null, row.character ?? null]);
const kindsIn = async (phase: string) => (await loadActiveEffects(db, g.gameId, phase)).map(e => e.effect).sort();
const kill = (c: string) => db.query('update seats set is_alive = false where id = $1', [g.seatOf(c).id]);

describe('loadActiveEffects', () => {
  it('loads a row in every phase through its ends_phase, and in no other', async () => {
    await write({ phase: 'N2', on: 'chef', effect: 'drunk', ends: 'D4', by: 'empath', character: 'courtier' });
    const found: string[] = [];
    for (const p of ['N1', 'D1', 'N2', 'D2', 'N3', 'D3', 'N4', 'D4', 'N5', 'D5']) {
      if ((await kindsIn(p)).length) found.push(p);
    }
    expect(found).toEqual(['N2', 'D2', 'N3', 'D3', 'N4', 'D4']);
  });

  it('gives each row as an effect: seats for players, its end, and only the flags its character sets', async () => {
    await write({ phase: 'N2', on: 'chef', effect: 'drunk', ends: 'D4', by: 'empath', character: 'courtier' });
    expect(await loadActiveEffects(db, g.gameId, 'N3')).toEqual([{
      seatId: g.seatOf('chef').id, effect: 'drunk', sourceSeatId: g.seatOf('empath').id, sourceCharacterId: 'courtier',
      endsPhase: 'D4', needsLiveSource: false, needsHealthySource: false,
    }]);
  });

  it('follows the rule for rows with no ends_phase', async () => {
    await write({ phase: 'N2', on: 'chef', effect: 'poisoned', by: 'poisoner', character: 'poisoner' });
    await write({ phase: 'N2', on: 'chef', effect: 'protected' });
    await write({ phase: 'N2', on: 'empath', effect: 'used' });
    expect(await kindsIn('N2')).toEqual(['poisoned', 'protected', 'used']);
    expect(await kindsIn('D2')).toEqual(['poisoned', 'used']);
    expect(await kindsIn('N3')).toEqual(['used']);
  });

  it('still loads the poison of a dead Poisoner, marked as needing a live source', async () => {
    await write({ phase: 'N2', on: 'chef', effect: 'poisoned', by: 'poisoner', character: 'poisoner' });
    await kill('poisoner');
    expect(await loadActiveEffects(db, g.gameId, 'D2')).toMatchObject([{ effect: 'poisoned', needsLiveSource: true }]);
  });

  it('a Storyteller’s poison has no source and needs none', async () => {
    await write({ phase: 'N2', on: 'chef', effect: 'poisoned' });
    expect(await loadActiveEffects(db, g.gameId, 'D2')).toMatchObject([{ sourceSeatId: null, sourceCharacterId: null, needsLiveSource: false }]);
  });

  it('gives effects in the order they were made', async () => {
    await write({ phase: 'N10', on: 'chef', effect: 'used' });
    await write({ phase: 'D2', on: 'chef', effect: 'grandchild' });
    await write({ phase: 'N2', on: 'chef', effect: 'appears_dead' });
    expect((await loadActiveEffects(db, g.gameId, 'N10')).map(e => e.effect)).toEqual(['appears_dead', 'grandchild', 'used']);
  });

  it('leaves other games alone', async () => {
    const other = await startedGame(db, ['washerwoman', 'empath', 'chef', 'poisoner', 'imp'], { groupId: g.groupId });
    await write({ phase: 'N2', on: 'chef', effect: 'used' });
    expect(await loadActiveEffects(db, other.gameId, 'N2')).toEqual([]);
  });
});

describe('daySeats', () => {
  const seatOn = async (day: number, c: string) => (await daySeats(db, g.gameId, day)).find(s => s.characterId === c)!;

  it('carries the day’s effects, without the poison of a Poisoner who has died', async () => {
    await write({ phase: 'N2', on: 'chef', effect: 'poisoned', by: 'poisoner', character: 'poisoner' });
    await write({ phase: 'N1', on: 'empath', effect: 'drunk', ends: 'D2', by: 'chef', character: 'courtier' });
    expect((await seatOn(2, 'chef')).poisoned).toBe(true);
    expect((await seatOn(2, 'chef')).effects.map(e => e.effect)).toEqual(['drunk', 'poisoned']);
    expect((await seatOn(3, 'chef')).effects).toEqual([]);

    await kill('poisoner');
    expect((await seatOn(2, 'chef')).poisoned).toBe(false);
    expect((await seatOn(2, 'chef')).effects.map(e => e.effect)).toEqual(['drunk']);
  });
});
