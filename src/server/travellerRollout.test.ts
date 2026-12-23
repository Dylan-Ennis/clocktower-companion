import { PGlite } from '@electric-sql/pglite';
import { daySeats } from '@/server/day';
import { applyMigrations, pgliteDb, type Db } from '@/server/db';
import { endGame } from '@/server/endGame';
import { exportGroup } from '@/server/export';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { reopenPrompt } from '@/server/nightSt';
import { startedGame } from '@/server/nightTestKit';
import { createTestDb } from '@/server/testDb';
import { applyTravellerAbility } from '@/server/travellerAbilities';
import { addTraveller } from '@/server/travellers';

const CHARACTERS = ['chef', 'empath', 'monk', 'poisoner', 'imp'];

/** The upsert shipped before Traveller abilities. Both app versions can run during a deploy. */
async function saveFromDeployedApp(db: Db, gameId: string, phase: string, playerId: string, targetId: string) {
  const { rows: [saved] } = await db.query<{ id: string; target_1_id: string }>(
    `insert into night_actions (game_id, phase, player_id, character_id_used, target_1_id, target_2_id, target_3_id, target_character_id)
     values ($1, $2, $3, 'poisoner', $4, null, null, null)
     on conflict (game_id, phase, player_id) do update set target_1_id = excluded.target_1_id, target_2_id = excluded.target_2_id,
       target_3_id = excluded.target_3_id, target_character_id = excluded.target_character_id, submitted_at = excluded.submitted_at
     returning id, target_1_id`,
    [gameId, phase, playerId, targetId],
  );
  return saved;
}

it('keeps existing and new phone saves working when the migration runs during a game', async () => {
  const pg = new PGlite();
  try {
    await applyMigrations(pg, { upTo: '20261223000001' });
    const db = pgliteDb(pg);
    const { rows: [group] } = await db.query<{ id: string }>(
      `insert into groups (name, group_code, admin_code_hash) values ('Rollout', 'GROUP', 'unused') returning id`);
    const { rows: [game] } = await db.query<{ id: string }>(
      `insert into games (group_id, room_code, st_code_hash, script_id, player_count, play_mode, status, current_phase)
       values ($1, 'ROOM', 'unused', 'trouble-brewing', 5, 'online', 'in_progress', 'N1') returning id`, [group.id]);
    const { rows: players } = await db.query<{ id: string; name_key: string }>(
      `insert into players (group_id, display_name, name_key) values
       ($1, 'Poisoner', 'poisoner'), ($1, 'Chef', 'chef'), ($1, 'Empath', 'empath') returning id, name_key`, [group.id]);
    const ids = Object.fromEntries(players.map(p => [p.name_key, p.id]));
    const original = await saveFromDeployedApp(db, game.id, 'N1', ids.poisoner, ids.chef);

    await applyMigrations(pg);

    expect(await saveFromDeployedApp(db, game.id, 'N1', ids.poisoner, ids.empath))
      .toEqual({ id: original.id, target_1_id: ids.empath });
    const next = await saveFromDeployedApp(db, game.id, 'N2', ids.poisoner, ids.empath);
    expect(next.id).not.toBe(original.id);
    expect(next.target_1_id).toBe(ids.empath);
  } finally {
    await pg.close();
  }
});

it('keeps a Barista repeat separate from a save made by the deployed app', async () => {
  const db = await createTestDb();
  const g = await startedGame(db, CHARACTERS, { playMode: 'online' });
  const barista = await addTraveller(db, g.gameId, { playerName: 'Barista', travellerType: 'barista', alignment: 'good' });
  const poisoner = g.seatOf('poisoner');
  const chef = g.seatOf('chef');
  const empath = g.seatOf('empath');
  const monk = g.seatOf('monk');
  await openNight(db, g.gameId);
  await applyTravellerAbility(db, g.gameId, { kind: 'barista', seatId: barista.seatId, targetSeatId: poisoner.id, mode: 'repeat' });
  const ordinary = (await openPrompt(db, poisoner))!;
  await submitPrompt(db, poisoner, { promptId: ordinary.promptId, targetSeatIds: [chef.id] });
  const { rows: [firstAction] } = await db.query<{ id: string }>(
    `select id from night_actions where game_id = $1 and phase = 'N1' and player_id = $2`, [g.gameId, poisoner.playerId]);
  const repeat = (await openPrompt(db, poisoner))!;
  await submitPrompt(db, poisoner, { promptId: repeat.promptId, targetSeatIds: [monk.id] });
  await reopenPrompt(db, g.gameId, poisoner.id, 'repeat');
  const reopened = (await openPrompt(db, poisoner))!;
  await submitPrompt(db, poisoner, { promptId: reopened.promptId, targetSeatIds: [empath.id] });

  const ordinaryRow = await saveFromDeployedApp(db, g.gameId, 'N1', poisoner.playerId, monk.playerId);
  expect(ordinaryRow.id).toBe(firstAction.id);
  await dawn(db, g.gameId);
  const impaired = (await daySeats(db, g.gameId, 1)).filter(s => s.impaired).map(s => s.seatId);
  expect(impaired).toEqual(expect.arrayContaining([empath.id, monk.id]));
  expect(impaired).not.toContain(chef.id);

  await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
  const csv = (await exportGroup(db, g.groupId))['night_actions.csv'];
  const [header, ...rows] = csv.trimEnd().split(/\r?\n/).map(line => line.split(','));
  const actions = rows.map(row => Object.fromEntries(header.map((column, i) => [column, row[i]])));
  expect(actions).toHaveLength(2);
  expect(actions).toContainEqual(expect.objectContaining({ id: ordinaryRow.id, phase: 'N1', target_1_id: monk.playerId, ability_repeat: 'false' }));
  expect(actions).toContainEqual(expect.objectContaining({ phase: 'N1', target_1_id: empath.playerId, ability_repeat: 'true' }));
});
