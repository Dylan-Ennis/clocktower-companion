import { createTestDb } from '@/server/testDb';
import { dawn, nightNumber, openNight, poisonSource } from '@/server/night';
import { startedGame } from '@/server/nightTestKit';
import type { Db } from '@/server/db';
import type { SeatRow } from '@/server/games';
import { sendInfo } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill } from '@/server/nightSt';
import { phoneView, revealNext } from '@/server/phone';

let db: Db;
beforeEach(async () => { db = await createTestDb(); });

const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);
// 8 players: 5 Townsfolk, 1 Outsider (the Drunk, shown the Monk), 1 Minion, 1 Demon.
const EIGHT = ['empath', 'fortuneteller', 'washerwoman', 'chef', 'soldier', 'drunk', 'poisoner', 'imp'];

type PromptRow = { seat_id: string; title: string; header: string | null; record_as: string; acting_character_id: string; alive_at_dusk: boolean; closed_at: string | null };
const prompts = async (gameId: string, phase: string) =>
  (await db.query<PromptRow>(
    `select np.seat_id, np.title, np.header, np.record_as, np.acting_character_id, np.alive_at_dusk, np.closed_at
     from night_prompts np join seats s on s.id = np.seat_id where np.game_id = $1 and np.phase = $2 order by s.seat_number`,
    [gameId, phase],
  )).rows;

const phaseOf = async (gameId: string) =>
  (await db.query<{ current_phase: string }>('select current_phase from games where id = $1', [gameId])).rows[0].current_phase;

describe('nightNumber', () => {
  it('reads the number from a phase label', () => {
    expect(nightNumber('N3')).toBe(3);
    expect(nightNumber('D12')).toBe(12);
  });
});

describe('openNight (Dusk)', () => {
  it('gives every seat one prompt on night 1, real or decoy', async () => {
    const g = await startedGame(db, EIGHT);
    const r = await openNight(db, g.gameId);
    const rows = await prompts(g.gameId, 'N1');
    expect(rows).toHaveLength(8);
    const at = (id: string) => rows.find(p => p.seat_id === g.seatOf(id).id)!;
    expect(at('poisoner')).toMatchObject({ title: 'Choose a player to poison', record_as: 'night_action' });
    expect(at('fortuneteller')).toMatchObject({ title: 'Choose two players', record_as: 'night_action' });
    expect(at('imp')).toMatchObject({ title: 'Pick the player you suspect most', record_as: 'suspicion' });
    // The Monk doesn't act on night 1, so the Drunk who thinks they're the Monk gets the decoy too.
    expect(at('drunk')).toMatchObject({ acting_character_id: 'monk', record_as: 'suspicion' });
    // Eight seats, the Storyteller and the table screen.
    expect(r.ring).toHaveLength(10);
    expect(new Set(r.ring).size).toBe(10);
  });

  it('cannot be tapped twice, even at the same moment', async () => {
    const g = await startedGame(db, EIGHT);
    const results = await Promise.all([openNight(db, g.gameId).then(() => 'ok', e => e.code), openNight(db, g.gameId).then(() => 'ok', e => e.code)]);
    expect(results.sort()).toEqual(['INVALID_STATE', 'ok']);
    expect(await prompts(g.gameId, 'N1')).toHaveLength(8);
    expect((await errOf(openNight(db, g.gameId)))?.code).toBe('INVALID_STATE');
  });

  it('starts the next night from the day, with dead seats on the decoy', async () => {
    const g = await startedGame(db, EIGHT);
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    await db.query('update seats set is_alive = false where id = $1', [g.seatOf('poisoner').id]);
    await openNight(db, g.gameId);
    expect(await phaseOf(g.gameId)).toBe('N2');
    const rows = await prompts(g.gameId, 'N2');
    expect(rows.find(p => p.seat_id === g.seatOf('poisoner').id)).toMatchObject({ alive_at_dusk: false, record_as: 'suspicion' });
    expect(rows.find(p => p.seat_id === g.seatOf('imp').id)).toMatchObject({ title: 'Choose a player to kill', header: null });
    expect(rows.find(p => p.seat_id === g.seatOf('drunk').id)).toMatchObject({ title: 'Choose a player to protect' });
    const { rows: phases } = await db.query<{ phase: string; ended: boolean; alive_count_at_start: number }>(
      `select phase, ended_at is not null as ended, alive_count_at_start from phases where game_id = $1 order by started_at, phase`, [g.gameId]);
    expect(phases).toEqual([
      { phase: 'N1', ended: true, alive_count_at_start: 8 },
      { phase: 'D1', ended: true, alive_count_at_start: 8 },
      { phase: 'N2', ended: false, alive_count_at_start: 7 },
    ]);
  });

  it('tells a Scarlet Woman who became the Imp today, in her Imp prompt', async () => {
    const g = await startedGame(db, ['empath', 'fortuneteller', 'washerwoman', 'chef', 'soldier', 'drunk', 'scarletwoman', 'imp']);
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    const sw = g.seatOf('scarletwoman');
    await db.query(`update seats set current_character_id = 'imp' where id = $1`, [sw.id]);
    await db.query(
      `insert into role_changes (game_id, phase, player_id, from_character_id, to_character_id, from_alignment, to_alignment, cause)
       values ($1, 'D1', $2, 'scarletwoman', 'imp', 'evil', 'evil', 'scarlet_woman')`, [g.gameId, sw.playerId]);
    await openNight(db, g.gameId);
    const row = (await prompts(g.gameId, 'N2')).find(p => p.seat_id === sw.id);
    expect(row).toMatchObject({ title: 'Choose a player to kill', header: 'You are now the Imp' });
  });
});

describe('dawn', () => {
  it('is refused before Dusk', async () => {
    const g = await startedGame(db, EIGHT);
    expect((await errOf(dawn(db, g.gameId)))?.code).toBe('INVALID_STATE');
  });

  it('ends the night: closes prompts, starts the day, records poison', async () => {
    const g = await startedGame(db, EIGHT);
    await openNight(db, g.gameId);
    const poisoner = g.seatOf('poisoner');
    const empath = g.seatOf('empath');
    await db.query(
      `insert into night_actions (game_id, phase, player_id, character_id_used, target_1_id) values ($1, 'N1', $2, 'poisoner', $3)`,
      [g.gameId, poisoner.playerId, empath.playerId]);
    await db.query(`update night_prompts set submitted_at = now() where seat_id = $1`, [poisoner.id]);
    const r = await dawn(db, g.gameId);
    expect(r.ring).toHaveLength(10);
    expect(await phaseOf(g.gameId)).toBe('D1');
    const rows = await prompts(g.gameId, 'N1');
    expect(rows.filter(p => p.seat_id !== poisoner.id).every(p => p.closed_at !== null)).toBe(true);
    const { rows: effects } = await db.query('select phase, player_id, effect, source_player_id from status_effects where game_id = $1', [g.gameId]);
    expect(effects).toEqual([{ phase: 'N1', player_id: empath.playerId, effect: 'poisoned', source_player_id: poisoner.playerId }]);
    const { rows: [action] } = await db.query('select was_poisoned, was_drunk, ability_worked from night_actions where player_id = $1', [poisoner.playerId]);
    expect(action).toEqual({ was_poisoned: false, was_drunk: false, ability_worked: true });
    expect((await errOf(dawn(db, g.gameId)))?.code).toBe('INVALID_STATE');
  });
});

describe('the dawn release (Review Focus 1)', () => {
  const screens = async (g: { seats: SeatRow[] }) => Promise.all(g.seats.map(async s => (await phoneView(db, s)).screen));

  it('with nothing sent, gives info rows their suggestion and every other seat "Nothing new"', async () => {
    const g = await startedGame(db, EIGHT);
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    expect(new Set(await screens(g))).toEqual(new Set(['reveal_ready']));
    // The Fortune Teller never chose, so has no answer; the Drunk thinks they're the Monk (asleep on night 1).
    const informed = new Set(['empath', 'washerwoman', 'chef']);
    for (const [i, s] of g.seats.entries()) {
      const card = await revealNext(db, s);
      if (informed.has(EIGHT[i])) expect(card).toMatchObject({ kind: 'info' });
      else expect(card).toEqual({ kind: 'nothing', text: 'Nothing new for you tonight.' });
      expect(await revealNext(db, s)).toBeNull();
    }
  });

  it('releases sent info only at dawn, and everyone else gets "Nothing new"', async () => {
    const g = await startedGame(db, EIGHT);
    await openNight(db, g.gameId);
    const ww = g.seatOf('washerwoman');
    await sendInfo(db, g.gameId, ww.id, { draft: { type: 'two_players_one_character', playerSeatIds: [g.seatOf('empath').id, g.seatOf('chef').id], characterId: 'empath' } });
    expect((await screens(g)).includes('reveal_ready')).toBe(false);
    await dawn(db, g.gameId);
    expect(await revealNext(db, ww)).toEqual({ kind: 'info', text: 'One of P1 or P4 is the Empath.' });
    expect(await revealNext(db, ww)).toBeNull();
    expect(await revealNext(db, g.seatOf('soldier'))).toMatchObject({ kind: 'nothing' });
  });

  it('tells a Minion who became the Imp, instead of "Nothing new"', async () => {
    const g = await startedGame(db, EIGHT);
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s); // night 1's cards
    await openNight(db, g.gameId);
    const imp = g.seatOf('imp');
    const p = (await openPrompt(db, imp))!;
    await submitPrompt(db, imp, { promptId: p.promptId, targetSeatIds: [imp.id] });
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: imp.id, newImpSeatId: g.seatOf('poisoner').id });
    await dawn(db, g.gameId);
    const card = await revealNext(db, g.seatOf('poisoner'));
    // Same look as every other dawn card, so nobody can spot the new Imp's phone.
    expect(card).toMatchObject({ kind: 'info' });
    expect((card as { text: string }).text).toMatch(/^You are now the Imp\. /);
    expect(await revealNext(db, g.seatOf('poisoner'))).toBeNull();
    expect(await revealNext(db, imp)).toMatchObject({ kind: 'nothing' });
  });
});

describe('dawn poison fallback', () => {
  const poison = (seatId: string, sourceSeatId: string, sourceCharacterId: string) => ({
    actionId: `act-${sourceSeatId}`,
    effect: { seatId, effect: 'poisoned' as const, sourceSeatId, sourceCharacterId, needsLiveSource: true },
  });
  const made = [poison('A', 'p1', 'poisoner'), poison('B', 'p2', 'pukka')];
  it('names the poison’s own source, whichever character made it', () => {
    expect(poisonSource(made, [], 'A', 'poisoner')).toEqual({ seatId: 'p1', characterId: 'poisoner', actionId: 'act-p1' });
    expect(poisonSource(made, [], 'B', 'pukka')).toEqual({ seatId: 'p2', characterId: 'pukka', actionId: 'act-p2' });
  });
  it('with no matching effect, still names the character and its seat from the actions', () => {
    const actions = [{ id: 'x1', seatId: 'p9', actingAs: 'pukka', targetSeatIds: ['C'] }];
    expect(poisonSource([], actions, 'C', 'pukka')).toEqual({ seatId: 'p9', characterId: 'pukka', actionId: 'x1' });
  });
  it('the Storyteller’s own poison has no source', () => {
    expect(poisonSource(made, [], 'A', 'storyteller')).toBeNull();
  });
});

describe('dawn with two poison sources', () => {
  it('writes each poison row with its own source, and was_poisoned follows each', async () => {
    const g = await startedGame(db, EIGHT);
    await openNight(db, g.gameId);
    const [poisoner, empath, washerwoman] = [g.seatOf('poisoner'), g.seatOf('empath'), g.seatOf('washerwoman')];
    const act = async (who: { playerId: string }, character: string, target?: { playerId: string }) =>
      (await db.query<{ id: string }>(
        `insert into night_actions (game_id, phase, player_id, character_id_used, target_1_id) values ($1, 'N1', $2, $3, $4) returning id`,
        [g.gameId, who.playerId, character, target?.playerId ?? null])).rows[0].id;
    const poisonStep = await act(poisoner, 'poisoner', empath);
    await act(empath, 'empath');
    await act(washerwoman, 'washerwoman');
    // The Storyteller's own call poisons the Washerwoman: a second source, with no character.
    await db.query(`update night_prompts set st_poisoned = true where seat_id = $1 and phase = 'N1'`, [washerwoman.id]);
    await dawn(db, g.gameId);

    const { rows: effects } = await db.query(
      `select player_id, source_player_id, source_character_id, step_action_id from status_effects
       where game_id = $1 and phase = 'N1' and effect = 'poisoned'`, [g.gameId]);
    expect(effects).toHaveLength(2);
    expect(effects).toContainEqual({ player_id: empath.playerId, source_player_id: poisoner.playerId, source_character_id: 'poisoner', step_action_id: poisonStep });
    expect(effects).toContainEqual({ player_id: washerwoman.playerId, source_player_id: null, source_character_id: null, step_action_id: null });
    const { rows: acts } = await db.query<{ player_id: string; was_poisoned: boolean }>(
      'select player_id, was_poisoned from night_actions where game_id = $1', [g.gameId]);
    const poisoned = Object.fromEntries(acts.map(a => [a.player_id, a.was_poisoned]));
    expect(poisoned).toEqual({ [poisoner.playerId]: false, [empath.playerId]: true, [washerwoman.playerId]: true });
  });
});
