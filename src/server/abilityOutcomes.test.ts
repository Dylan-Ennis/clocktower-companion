import { endGame } from '@/server/endGame';
import { exportGroup } from '@/server/export';
import { startedGame } from '@/server/nightTestKit';
import { groupStats } from '@/server/stats';
import { createTestDb } from '@/server/testDb';
import type { Db } from '@/server/db';

const CAST = ['monk', 'slayer', 'virgin', 'ravenkeeper', 'empath', 'drunk', 'poisoner', 'imp'];

async function recordOutcomes(db: Db, game: Awaited<ReturnType<typeof startedGame>>) {
  const p = (character: string) => game.seatOf(character).playerId;
  await db.query(
    `insert into night_actions
       (game_id, phase, player_id, character_id_used, target_1_id, was_poisoned, was_drunk, ability_worked, outcome)
     values ($1, 'N2', $2, 'monk', $3, false, false, true, null),
            ($1, 'N3', $2, 'monk', $3, true, false, false, null),
            ($1, 'N2', $4, 'monk', $3, false, true, false, null),
            ($1, 'N2', $5, 'imp', $3, false, false, true, 'blocked_by_monk'),
            ($1, 'N3', $6, 'poisoner', $2, false, false, true, null)`,
    [game.gameId, p('monk'), p('empath'), p('drunk'), p('imp'), p('poisoner')],
  );
  await db.query(
    `insert into status_effects (game_id, phase, player_id, effect, source_player_id)
     values ($1, 'N2', $3, 'protected', $2), ($1, 'N3', $2, 'poisoned', $4)`,
    [game.gameId, p('monk'), p('empath'), p('poisoner')],
  );
  await db.query(
    `insert into day_abilities (game_id, phase, player_id, character_id, target_id, result)
     values ($1, 'D1', $2, 'slayer', $5, 'slayer_miss'),
            ($1, 'D2', $3, 'slayer', $6, 'slayer_hit'),
            ($1, 'D3', $4, 'virgin', $5, 'virgin_triggered')`,
    [game.gameId, p('poisoner'), p('slayer'), p('virgin'), p('empath'), p('imp')],
  );
  await db.query(`insert into deaths (game_id, phase, player_id, cause) values ($1, 'D3', $2, 'virgin_trigger')`,
    [game.gameId, p('empath')]);
  await db.query(
    `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_is_true, released_at)
     values ($1, 'N2', $2, 'character', 'poisoner', 'true', now()),
            ($1, 'N3', $2, 'character', 'imp', 'true', null)`,
    [game.gameId, p('ravenkeeper')],
  );
  await db.query(
    `insert into role_changes (game_id, phase, player_id, from_character_id, to_character_id, cause)
     values ($1, 'N2', $2, 'poisoner', 'imp', 'starpass')`, [game.gameId, p('poisoner')],
  );
}

describe('Trouble Brewing ability outcomes', () => {
  it('shows recorded outcomes in Stats and exports the same counts per finished game', async () => {
    const db = await createTestDb();
    const practice = await startedGame(db, CAST, { drunkShown: 'soldier' });
    await recordOutcomes(db, practice);
    await endGame(db, practice.gameId, { winningTeam: 'good', winReason: 'demon_killed_by_slayer', notes: null });

    const stats = await groupStats(db, practice.groupId, { includePractice: true, scriptId: 'trouble-brewing' });
    expect(stats.abilityOutcomeNames).toMatchObject({ monk: 'Monk', slayer: 'Slayer', scarletWoman: 'Scarlet Woman' });
    const expected = {
      monks_dealt: 1, monk_choices: 2, monk_protections: 1, monk_kills_blocked: 1, monk_poisoned_choices: 1,
      slayers_dealt: 1, slayer_shots: 1, slayer_hits: 1, slayer_other_shots: 1,
      poisoner_choices: 1, poisons_applied: 1, poisoned_actions_disabled: 1,
      virgin_executions: 1, ravenkeepers_dealt: 1, ravenkeeper_readings: 1, ravenkeeper_true_readings: 1,
      imp_starpasses: 1, scarlet_woman_takeovers: 0,
    };
    expect(stats.abilityOutcomes).toEqual({ games: 1, ...expected });

    const files = await exportGroup(db, practice.groupId);
    const [keys, ...rows] = files['ability_outcomes.csv'].trimEnd().split('\r\n').map(row => row.split(','));
    expect(rows).toHaveLength(1);
    expect(Object.fromEntries(keys.map((key, index) => [key, rows[0][index]]))).toEqual({
      game_id: practice.gameId, room_code: practice.roomCode, is_practice: 'true',
      ...Object.fromEntries(Object.entries(expected).map(([key, value]) => [key, String(value)])),
    });
  });

  it('honors practice and script filters and excludes running games and other groups', async () => {
    const db = await createTestDb();
    const practice = await startedGame(db, CAST, { drunkShown: 'soldier' });
    await recordOutcomes(db, practice);
    await endGame(db, practice.gameId, { winningTeam: 'good', winReason: 'other', notes: null });
    const sameGroup = { groupId: practice.groupId, drunkShown: 'soldier' };
    const regular = await startedGame(db, CAST, { ...sameGroup, isPractice: false });
    await endGame(db, regular.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
    const running = await startedGame(db, CAST, { ...sameGroup, isPractice: false });
    await recordOutcomes(db, running);
    const other = await startedGame(db, CAST, { drunkShown: 'soldier' });
    await recordOutcomes(db, other);
    await endGame(db, other.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });

    expect((await groupStats(db, practice.groupId, { includePractice: false })).abilityOutcomes)
      .toMatchObject({ games: 1, monk_kills_blocked: 0, slayer_shots: 0 });
    expect((await groupStats(db, practice.groupId, { includePractice: true, scriptId: 'bad-moon-rising' })).abilityOutcomes.games).toBe(0);
    expect((await groupStats(db, practice.groupId, { includePractice: true })).abilityOutcomes)
      .toMatchObject({ games: 2, monk_kills_blocked: 1, slayer_shots: 1 });
    const csv = (await exportGroup(db, practice.groupId))['ability_outcomes.csv'];
    expect(csv).toContain(practice.gameId);
    expect(csv).toContain(regular.gameId);
    expect(csv).not.toContain(running.gameId);
    expect(csv).not.toContain(other.gameId);
  });
});
