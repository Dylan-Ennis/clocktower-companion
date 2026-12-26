import { createTestDb } from '@/server/testDb';
import { addNomination, dayView, deleteNomination, execute, markDeath, recordSlayerShot, recordVirgin, setGhostVote, setLoggingLevel, setVotes, undoDeath, undoExecution } from '@/server/day';
import { dawn, executedToday, openNight } from '@/server/night';
import { DAY_GAME, toDay1, toDay2 } from '@/server/dayTestKit';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import type { StartedGame } from '@/server/nightTestKit';
import { stView } from '@/server/stView';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);
const id = (c: string) => g.seatOf(c).id;
const nominate = async (by: string, of: string) => (await addNomination(db, g.gameId, id(by), id(of))).nominationId;
const view = async () => (await dayView(db, g.gameId))!;
const nom = async (nominationId: string) => (await view()).nominations.find(n => n.id === nominationId)!;
const seatRow = async (c: string) =>
  (await db.query<{ ghost_vote_used: boolean }>('select ghost_vote_used from seats where id = $1', [id(c)])).rows[0];

beforeEach(async () => {
  db = await createTestDb();
  g = await toDay1(db);
});

describe('nominations', () => {
  it('records the threshold from the living players', async () => {
    const n = await nominate('chef', 'imp');
    expect(await nom(n)).toMatchObject({ nominatorSeatId: id('chef'), nomineeSeatId: id('imp'), voteCount: 0, threshold: 6, aliveCount: 11, onTheBlock: false, executed: false });
    expect(await view()).toMatchObject({ phase: 'D1', aliveCount: 11, threshold: 6, loggingLevel: 'light', executionDone: false });
  });

  it('enforces one nomination per nominator and per nominee each day', async () => {
    await nominate('chef', 'imp');
    expect((await errOf(addNomination(db, g.gameId, id('chef'), id('mayor'))))?.code).toBe('BAD_REQUEST');
    expect((await errOf(addNomination(db, g.gameId, id('mayor'), id('imp'))))?.code).toBe('BAD_REQUEST');
  });

  it('refuses a dead nominator, and anything at night', async () => {
    await db.query('update seats set is_alive = false where id = $1', [id('chef')]);
    expect((await errOf(addNomination(db, g.gameId, id('chef'), id('imp'))))?.code).toBe('BAD_REQUEST');
    const { openNight } = await import('@/server/night');
    await openNight(db, g.gameId);
    expect((await errOf(addNomination(db, g.gameId, id('mayor'), id('imp'))))?.code).toBe('INVALID_STATE');
    expect(await dayView(db, g.gameId)).toBeNull();
  });
});

describe('votes and the block (Review Focus 1)', () => {
  it('follows the highest count, with a tie meaning nobody', async () => {
    const a = await nominate('chef', 'imp');
    await setVotes(db, g.gameId, a, { count: 6 });
    expect((await nom(a)).onTheBlock).toBe(true);
    const b = await nominate('mayor', 'saint');
    await setVotes(db, g.gameId, b, { count: 7 });
    expect((await nom(a)).onTheBlock).toBe(false);
    expect((await nom(b)).onTheBlock).toBe(true);
    await setVotes(db, g.gameId, b, { count: 6 });
    expect([(await nom(a)).onTheBlock, (await nom(b)).onTheBlock]).toEqual([false, false]);
    await deleteNomination(db, g.gameId, b);
    expect((await nom(a)).onTheBlock).toBe(true);
    expect((await errOf(setVotes(db, g.gameId, a, { count: 12 })))?.code).toBe('BAD_REQUEST');
  });
});

describe('the full logging level and ghost votes', () => {
  it('records each vote and uses a dead player’s ghost vote', async () => {
    await toDay2(db, g, 'chef');
    await setLoggingLevel(db, g.gameId, 'full');
    expect((await view()).loggingLevel).toBe('full');
    expect((await view()).diedLastNightSeatIds).toEqual([id('chef')]);

    const n = await nominate('mayor', 'imp');
    const yes = ['washerwoman', 'slayer', 'virgin', 'empath', 'mayor', 'chef'].map(id);
    await setVotes(db, g.gameId, n, { yesSeatIds: yes });
    expect(await nom(n)).toMatchObject({ voteCount: 6, threshold: 5, onTheBlock: true });
    expect((await nom(n)).yesSeatIds?.sort()).toEqual([...yes].sort());
    const { rows } = await db.query<{ voted_yes: boolean; was_ghost_vote: boolean }>('select voted_yes, was_ghost_vote from votes where nomination_id = $1', [n]);
    expect(rows).toHaveLength(11);
    expect(rows.filter(r => r.was_ghost_vote)).toHaveLength(1);
    expect((await seatRow('chef')).ghost_vote_used).toBe(true);

    await setVotes(db, g.gameId, n, { yesSeatIds: yes.slice(0, 5) });
    expect((await seatRow('chef')).ghost_vote_used).toBe(false);

    await setVotes(db, g.gameId, n, { yesSeatIds: yes });
    const m = await nominate('slayer', 'saint');
    expect((await errOf(setVotes(db, g.gameId, m, { yesSeatIds: [id('chef')] })))?.code).toBe('BAD_REQUEST');
  });

  it('lets the Storyteller mark a ghost vote by hand', async () => {
    await setGhostVote(db, g.gameId, id('chef'), true);
    expect((await seatRow('chef')).ghost_vote_used).toBe(true);
    await setGhostVote(db, g.gameId, id('chef'), false);
    expect((await seatRow('chef')).ghost_vote_used).toBe(false);
  });
});

describe('executions (Review Focus 2)', () => {
  const putOnBlock = async (by: string, of: string) => {
    const n = await nominate(by, of);
    await setVotes(db, g.gameId, n, { count: 6 });
    return n;
  };
  const seatState = async (c: string) =>
    (await db.query<{ is_alive: boolean; death_cause: string | null; current_character_id: string }>(
      'select is_alive, death_cause, current_character_id from seats where id = $1', [id(c)])).rows[0];

  it('executes the player on the block once a day, and undo allows it again', async () => {
    const n = await putOnBlock('chef', 'mayor');
    await execute(db, g.gameId, n, { scarletWomanTakesOver: false });
    expect(await seatState('mayor')).toMatchObject({ is_alive: false, death_cause: 'execution' });
    expect(await nom(n)).toMatchObject({ executed: true });
    expect((await view()).executionDone).toBe(true);
    expect((await errOf(execute(db, g.gameId, n, { scarletWomanTakesOver: false })))?.code).toBe('INVALID_STATE');
    const [death] = (await view()).deathsToday;
    await undoDeath(db, g.gameId, death.deathId);
    expect(await seatState('mayor')).toMatchObject({ is_alive: true, death_cause: null });
    expect((await view()).executionDone).toBe(false);
    await execute(db, g.gameId, n, { scarletWomanTakesOver: false });
    expect((await seatState('mayor')).is_alive).toBe(false);
  });

  it('refuses to execute someone not on the block', async () => {
    const n = await nominate('chef', 'mayor');
    expect((await errOf(execute(db, g.gameId, n, { scarletWomanTakesOver: false })))?.code).toBe('INVALID_STATE');
  });

  it('the Virgin executes a Townsfolk nominator, and that is the day’s execution', async () => {
    const n = await nominate('washerwoman', 'virgin');
    expect((await nom(n)).virgin).toEqual({ triggers: true, registrationPossible: false, recorded: null });
    await recordVirgin(db, g.gameId, n, true);
    expect(await seatState('washerwoman')).toMatchObject({ is_alive: false, death_cause: 'virgin_trigger' });
    expect((await nom(n)).virgin?.recorded).toBe('virgin_triggered');
    const m = await putOnBlock('chef', 'mayor');
    expect((await errOf(execute(db, g.gameId, m, { scarletWomanTakesOver: false })))?.code).toBe('INVALID_STATE');
    expect(await executedToday(db, g.gameId, 2)).toBe(true);
  });

  it('does not let a healthy Slayer record a miss against a living Imp', async () => {
    const shot = { shooterSeatId: id('slayer'), targetSeatId: id('imp'), hit: false, scarletWomanTakesOver: false };
    await expect(recordSlayerShot(db, g.gameId, shot)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect((await view()).slayerUsedSeatIds).toEqual([]);
    await recordSlayerShot(db, g.gameId, { ...shot, hit: true });
    expect(await seatState('imp')).toMatchObject({ is_alive: false });
  });
  it('a Slayer shot on the Imp kills it', async () => {
    await recordSlayerShot(db, g.gameId, { shooterSeatId: id('slayer'), targetSeatId: id('imp'), hit: true, scarletWomanTakesOver: false });
    expect(await seatState('imp')).toMatchObject({ is_alive: false, death_cause: 'slayer_shot' });
    const { rows } = await db.query<{ result: string }>(`select result::text as result from day_abilities where game_id = $1`, [g.gameId]);
    expect(rows).toEqual([{ result: 'slayer_hit' }]);
    expect((await view()).slayerUsedSeatIds).toEqual([id('slayer')]);
    expect(await seatState('scarletwoman')).toMatchObject({ is_alive: true, current_character_id: 'imp' });
  });
  it('spends a poisoned Slayer’s shot without killing the Demon even if a hit was selected', async () => {
    await openNight(db, g.gameId);
    const poisoner = g.seatOf('poisoner');
    const prompt = (await openPrompt(db, poisoner))!;
    await submitPrompt(db, poisoner, { promptId: prompt.promptId, targetSeatIds: [id('slayer')] });
    await dawn(db, g.gameId);
    await recordSlayerShot(db, g.gameId, { shooterSeatId: id('slayer'), targetSeatId: id('imp'), hit: true, scarletWomanTakesOver: false });
    expect(await seatState('imp')).toMatchObject({ is_alive: true });
    expect(await view()).toMatchObject({ slayerUsedSeatIds: [id('slayer')], shotsToday: [{ hit: false }] });
  });

  it('lets the Storyteller choose a hit when the Recluse registers as the Demon', async () => {
    g = await toDay1(db, DAY_GAME.map(c => c === 'saint' ? 'recluse' : c));
    await recordSlayerShot(db, g.gameId, { shooterSeatId: id('slayer'), targetSeatId: id('recluse'), hit: true, scarletWomanTakesOver: false });
    expect(await seatState('recluse')).toMatchObject({ is_alive: false, death_cause: 'slayer_shot' });
    expect(await seatState('imp')).toMatchObject({ is_alive: true });
  });

  it('spends the shot as a miss when the target is the dead former Demon', async () => {
    const n = await nominate('chef', 'imp');
    await setVotes(db, g.gameId, n, { count: 6 });
    await execute(db, g.gameId, n, { scarletWomanTakesOver: true });
    await recordSlayerShot(db, g.gameId, {
      shooterSeatId: id('slayer'), targetSeatId: id('imp'), hit: true, scarletWomanTakesOver: false,
    });
    const day = await view();
    expect(day.shotsToday).toMatchObject([{ targetSeatId: id('imp'), hit: false }]);
    expect(day.slayerUsedSeatIds).toEqual([id('slayer')]);
    expect(day.deathsToday).toHaveLength(1);
  });

  it('does not execute a nominator when the Virgin was already dead', async () => {
    await markDeath(db, g.gameId, id('virgin'));
    const n = await nominate('chef', 'virgin');
    expect((await nom(n)).virgin).toMatchObject({ triggers: false, registrationPossible: false });
    await expect(recordVirgin(db, g.gameId, n, true)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect((await view()).executionDone).toBe(false);
    expect((await seatState('chef')).is_alive).toBe(true);
  });

  it('the Scarlet Woman becomes the Imp when the Imp is executed (Review Focus 4)', async () => {
    const n = await putOnBlock('chef', 'imp');
    await execute(db, g.gameId, n, { scarletWomanTakesOver: true });
    expect((await seatState('scarletwoman')).current_character_id).toBe('imp');
    const { rows } = await db.query(`select 1 from role_changes where game_id = $1 and cause = 'scarlet_woman'`, [g.gameId]);
    expect(rows).toHaveLength(1);
    await openNight(db, g.gameId);
    const { rows: [p] } = await db.query<{ title: string; header: string | null }>(
      `select title, header from night_prompts where seat_id = $1 and phase = 'N2'`, [id('scarletwoman')]);
    expect(p).toEqual({ title: 'Choose a player to kill', header: 'You are now the Imp' });
  });

  it('refuses a Scarlet Woman takeover with fewer than 5 alive', async () => {
    for (const c of ['washerwoman', 'slayer', 'virgin', 'chef', 'empath', 'mayor', 'soldier']) {
      await db.query('update seats set is_alive = false where id = $1', [id(c)]);
    }
    const n = await nominate('saint', 'imp');
    await setVotes(db, g.gameId, n, { count: 3 });
    expect((await errOf(execute(db, g.gameId, n, { scarletWomanTakesOver: true })))?.code).toBe('BAD_REQUEST');
  });

  it('marks and undoes another death, even at night', async () => {
    await openNight(db, g.gameId);
    await markDeath(db, g.gameId, id('soldier'));
    expect(await seatState('soldier')).toMatchObject({ is_alive: false, death_cause: 'other' });
    const { rows: [d] } = await db.query<{ id: string }>(`select id from deaths where game_id = $1 and cause = 'other'`, [g.gameId]);
    await undoDeath(db, g.gameId, d.id);
    expect(await seatState('soldier')).toMatchObject({ is_alive: true, death_cause: null });
  });
});

describe('a Demon kill marked late (Plan 10)', () => {
  const seatState = async (c: string) =>
    (await db.query<{ is_alive: boolean; death_cause: string | null; died_in_phase: string | null }>(
      'select is_alive, death_cause::text as death_cause, died_in_phase from seats where id = $1', [id(c)])).rows[0];
  const death = async (c: string) =>
    (await db.query<{ id: string; phase: string; cause: string; caused_by_player_id: string | null }>(
      'select id, phase, cause::text as cause, caused_by_player_id from deaths where game_id = $1 and player_id = $2', [g.gameId, g.seatOf(c).playerId])).rows[0];

  it('saves the death under today as a Demon kill, credited to the living Demon, and can be undone', async () => {
    await markDeath(db, g.gameId, id('soldier'), { demonKill: true });
    const d = await death('soldier');
    expect(d).toMatchObject({ phase: 'D1', cause: 'demon_kill', caused_by_player_id: g.seatOf('imp').playerId });
    expect(await seatState('soldier')).toMatchObject({ is_alive: false, death_cause: 'demon_kill', died_in_phase: 'D1' });
    expect((await view()).deathsToday).toEqual([{ deathId: d.id, seatId: id('soldier'), cause: 'demon_kill' }]);

    await undoDeath(db, g.gameId, d.id);
    expect(await seatState('soldier')).toMatchObject({ is_alive: true, death_cause: null, died_in_phase: null });
    expect(await death('soldier')).toBeUndefined();
  });

  it('is credited to nobody when no Demon is alive (Review Focus 4)', async () => {
    await markDeath(db, g.gameId, id('scarletwoman'));
    await markDeath(db, g.gameId, id('imp'));
    await markDeath(db, g.gameId, id('chef'), { demonKill: true });
    expect(await death('chef')).toMatchObject({ phase: 'D1', cause: 'demon_kill', caused_by_player_id: null });
  });

  it('is refused at night: a Demon kill at night goes through the kill box', async () => {
    await openNight(db, g.gameId);
    expect(await errOf(markDeath(db, g.gameId, id('soldier'), { demonKill: true }))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await seatState('soldier')).toMatchObject({ is_alive: true });
  });

  it("still can't undo a real night kill from the day", async () => {
    await toDay2(db, g, 'chef');
    const d = await death('chef');
    expect(d).toMatchObject({ phase: 'N2', cause: 'demon_kill' });
    expect(await errOf(undoDeath(db, g.gameId, d.id))).toMatchObject({ code: 'INVALID_STATE' });
    expect(await seatState('chef')).toMatchObject({ is_alive: false });
  });

  it('tells the Storyteller which deaths can be undone right now', async () => {
    await markDeath(db, g.gameId, id('soldier'), { demonKill: true });
    await markDeath(db, g.gameId, id('mayor'));
    const undoable = async (c: string) => (await stView(db, g.gameId)).seats.find(s => s.id === id(c))!.undoableDeathId;
    expect(await undoable('soldier')).toBe((await death('soldier')).id);
    expect(await undoable('mayor')).toBe((await death('mayor')).id);
    expect(await undoable('chef')).toBeNull();
    await openNight(db, g.gameId);
    expect(await undoable('soldier')).toBeNull();
    expect(await undoable('mayor')).toBeNull();
  });
});

describe('review fixes', () => {
  it('counts every tap when votes are added one at a time, even all at once (review 1)', async () => {
    const n = await nominate('chef', 'imp');
    await setVotes(db, g.gameId, n, { count: 3 });
    await Promise.all([1, 2, 3].map(() => setVotes(db, g.gameId, n, { delta: 1 })));
    expect((await nom(n)).voteCount).toBe(6);
    await setVotes(db, g.gameId, n, { delta: -1 });
    expect((await nom(n)).voteCount).toBe(5);
    expect((await errOf(setVotes(db, g.gameId, n, { delta: -9 })))?.code).toBe('BAD_REQUEST');
  });

  it('undoes the execution of a player who was already dead (review 2)', async () => {
    await markDeath(db, g.gameId, id('mayor'));
    const n = await nominate('chef', 'mayor');
    await setVotes(db, g.gameId, n, { count: 6 });
    await execute(db, g.gameId, n, { scarletWomanTakesOver: false });
    expect((await view()).executionDone).toBe(true);
    await undoExecution(db, g.gameId, n);
    expect((await view()).executionDone).toBe(false);
    expect((await nom(n)).executed).toBe(false);
    const { rows } = await db.query<{ is_alive: boolean }>('select is_alive from seats where id = $1', [id('mayor')]);
    expect(rows[0].is_alive).toBe(false);
  });

  it('undoing an execution of a living player brings them back too', async () => {
    const n = await nominate('chef', 'mayor');
    await setVotes(db, g.gameId, n, { count: 6 });
    await execute(db, g.gameId, n, { scarletWomanTakesOver: false });
    await undoExecution(db, g.gameId, n);
    const { rows } = await db.query<{ is_alive: boolean }>('select is_alive from seats where id = $1', [id('mayor')]);
    expect(rows[0].is_alive).toBe(true);
    expect((await view()).deathsToday).toEqual([]);
  });

  it('requires the first healthy Virgin to execute a Townsfolk nominator', async () => {
    const n = await nominate('washerwoman', 'virgin');
    await expect(recordVirgin(db, g.gameId, n, false)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(setVotes(db, g.gameId, n, { count: 6 })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await recordVirgin(db, g.gameId, n, true);
    expect((await view()).executionDone).toBe(true);
  });
  it('lets the Storyteller change a Virgin ruling when a Spy can register as a Townsfolk', async () => {
    g = await toDay1(db, DAY_GAME.map(c => c === 'scarletwoman' ? 'spy' : c));
    const n = await nominate('spy', 'virgin');
    await recordVirgin(db, g.gameId, n, false);
    expect((await nom(n)).virgin?.recorded).toBe('no_effect');
    await recordVirgin(db, g.gameId, n, true);
    expect((await nom(n)).virgin?.recorded).toBe('virgin_triggered');
    expect((await errOf(recordVirgin(db, g.gameId, n, false)))?.code).toBe('INVALID_STATE');
    const m = await nominate('chef', 'mayor');
    await recordVirgin(db, g.gameId, m, false).catch(() => null); // not the Virgin: refused
    const k = await nominate('slayer', 'empath');
    await deleteNomination(db, g.gameId, k);
  });

  it('a nomination with only a "no effect" Virgin result can be deleted', async () => {
    const n = await nominate('saint', 'virgin');
    await recordVirgin(db, g.gameId, n, false);
    await deleteNomination(db, g.gameId, n);
    expect((await view()).nominations).toEqual([]);
  });

  it('re-entering votes keeps a vote cast while alive as a living vote (review 4)', async () => {
    await setLoggingLevel(db, g.gameId, 'full');
    const n = await nominate('mayor', 'imp');
    const yes = ['washerwoman', 'slayer', 'virgin', 'empath', 'mayor', 'chef'].map(id);
    await setVotes(db, g.gameId, n, { yesSeatIds: yes });
    await markDeath(db, g.gameId, id('chef'));
    await setVotes(db, g.gameId, n, { yesSeatIds: yes });
    const { rows } = await db.query<{ was_ghost_vote: boolean }>(
      'select was_ghost_vote from votes v join seats s on s.player_id = v.voter_id where v.nomination_id = $1 and s.id = $2', [n, id('chef')]);
    expect(rows).toEqual([{ was_ghost_vote: false }]);
    expect((await seatRow('chef')).ghost_vote_used).toBe(false);
  });

  it('shows a Virgin result only for that day’s nomination', async () => {
    const n = await nominate('saint', 'virgin');
    await recordVirgin(db, g.gameId, n, false);
    await openNight(db, g.gameId);
    const { dawn } = await import('@/server/night');
    await dawn(db, g.gameId);
    const again = await nominate('saint', 'virgin');
    expect((await nom(again)).virgin?.recorded).toBeNull();
  });
});
