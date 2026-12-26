// Plan 7: deferred night and info fixes (M1, M2, M16, M17, M19, M20, M21, M22).
import { createTestDb } from '@/server/testDb';
import { renderInfo, suggestInfo, type InfoContext, type InfoSeat } from '@/lib/rules/info';
import { buildNightChecklist } from '@/lib/rules/nightChecklist';
import { duskPromptFor } from '@/lib/rules/prompts';
import { dawn, openNight } from '@/server/night';
import { sendInfo } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, nightView, type NightRowCharacter } from '@/server/nightSt';
import { revealNext } from '@/server/phone';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import type { Db } from '@/server/db';

const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);

describe('pure night rules', () => {
  const drunkSeat = { seatId: 'd', characterId: 'drunk', drunkShownCharacterId: 'empath', aliveAtDusk: true };

  it('M1: the Drunk’s row carries the Drunk’s own hint too', () => {
    const rows = buildNightChecklist({ scriptId: 'trouble-brewing', night: 1, playerCount: 5, seats: [drunkSeat], executedToday: false, becameDemonTodaySeatId: null });
    const row = rows.find(r => r.kind === 'character');
    expect(row && 'hints' in row ? row.hints.join(' ') : '').toMatch(/The Drunk believes they are a Townsfolk/);
  });

  it('M2: night numbers start at 1', () => {
    expect(() => buildNightChecklist({ scriptId: 'trouble-brewing', night: 0, playerCount: 5, seats: [], executedToday: false, becameDemonTodaySeatId: null })).toThrow(RangeError);
    expect(() => duskPromptFor(drunkSeat, 0, null)).toThrow(RangeError);
  });
});

describe('info text and truth', () => {
  const seat = (characterId: string, n: number, alignment?: 'good' | 'evil'): InfoSeat => ({
    seatId: `s${n}`, seatNumber: n, name: `P${n}`, characterId, aliveNow: true, drunkShownCharacterId: null, ...(alignment ? { alignment } : {}),
  });
  const ctx = (seats: InfoSeat[], over: Partial<InfoContext> = {}): InfoContext => ({
    seats, receiverSeatId: 's1', redHerringSeatId: null, picks: [], executedSeatId: null, poisonedSeatIds: [], bluffs: [],
    night: 1, seed: 'game:N1', wokeTonightSeatIds: [], effects: [],
    protectedSeatId: null, masterSeatId: null, ...over,
  });

  it('M20: Demon info without bluffs leaves the bluff sentence out', () => {
    const c = ctx([seat('imp', 1), seat('poisoner', 2), seat('chef', 3)]);
    expect(renderInfo('demon_info', { type: 'demon_info' }, c)).toBe('Your Minions: P2.');
  });

  it('M21: the Spy’s grimoire marks the red herring, protection and master', () => {
    const c = ctx([seat('spy', 1), seat('chef', 2), seat('monk', 3), seat('butler', 4)],
      { redHerringSeatId: 's2', protectedSeatId: 's2', masterSeatId: 's3' });
    const lines = renderInfo('spy', { type: 'grimoire' }, c).split('\n');
    expect(lines[1]).toBe('2. P2: Chef · red herring · protected');
    expect(lines[2]).toBe('3. P3: Monk · master');
  });

  it('M22: a seat’s current alignment decides who is evil', () => {
    const seats = [seat('empath', 1), seat('chef', 2, 'evil'), seat('monk', 3)];
    expect(suggestInfo('empath', ctx(seats))).toEqual({ type: 'number', number: 1 });
  });
});

describe('on the server', () => {
  let db: Db;
  beforeEach(async () => { db = await createTestDb(); });
  const row = async (g: StartedGame, actingAs: string) =>
    (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === actingAs)!;

  it('M16: a Drunk Librarian who is the only Outsider gets a note', async () => {
    const g = await startedGame(db, ['empath', 'fortuneteller', 'washerwoman', 'chef', 'soldier', 'drunk', 'poisoner', 'imp'], { drunkShown: 'librarian' });
    await openNight(db, g.gameId);
    const lib = await row(g, 'librarian');
    expect(lib.info?.note).toBe('The Drunk is the only Outsider: any answer gives them false info.');
    expect((await row(g, 'washerwoman')).info?.note).toBeNull();
  });

  it('M19: info only goes to someone who wakes tonight', async () => {
    const g = await startedGame(db, ['monk', 'empath', 'chef', 'poisoner', 'soldier', 'washerwoman', 'imp']);
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    await openNight(db, g.gameId);
    const e = await errOf(sendInfo(db, g.gameId, g.seatOf('washerwoman').id, { draft: { type: 'two_players_one_character', playerSeatIds: [g.seats[0].id, g.seats[1].id], characterId: 'monk' } }));
    expect(e?.code).toBe('INVALID_STATE');
  });

  it.each([false, true])('M17: rechecks the Empath after the final kill (poisoned: %s)', async poisoned => {
    // Empath (seat 2) sits between the Monk and the Chef; behind the Chef is the Poisoner.
    const g = await startedGame(db, ['monk', 'empath', 'chef', 'poisoner', 'soldier', 'washerwoman', 'imp']);
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
    if (poisoned) {
      const poisoner = g.seatOf('poisoner');
      const prompt = (await openPrompt(db, poisoner))!;
      await submitPrompt(db, poisoner, { promptId: prompt.promptId, targetSeatIds: [g.seatOf('empath').id] });
    }
    await sendInfo(db, g.gameId, g.seatOf('empath').id, { draft: { type: 'number', number: 0 } });
    const truth = async () => (await db.query<{ t: string }>(
      `select info_is_true as t from info_given where game_id = $1 and player_id = $2 and info_type = 'number' and phase = 'N2'`,
      [g.gameId, g.seatOf('empath').playerId])).rows[0].t;
    expect(await truth()).toBe('true');
    const imp = g.seatOf('imp');
    const p = (await openPrompt(db, imp))!;
    await submitPrompt(db, imp, { promptId: p.promptId, targetSeatIds: [g.seatOf('chef').id] });
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: g.seatOf('chef').id, newImpSeatId: null });
    await dawn(db, g.gameId);
    expect(await truth()).toBe(poisoned ? 'false' : 'true');
    const card = await revealNext(db, g.seatOf('empath'));
    expect(card).toMatchObject({ kind: 'info', text: poisoned ? '0 of your living neighbours are evil.' : '1 of your living neighbours is evil.' });
    // The change is on the record (review Minor 4), and cards already shown are untouched.
    const { rows: ev } = await db.query<{ payload: { from: string; to: string } }>(
      `select payload from events where game_id = $1 and type = 'info_truth_rechecked'`, [g.gameId]);
    expect(ev.map(e => [e.payload.from, e.payload.to])).toEqual(poisoned ? [['true', 'false']] : []);
    const { rows: roles } = await db.query<{ n: number }>(
      `select count(*)::int as n from info_given where game_id = $1 and info_type = 'role' and info_is_true <> 'true' and player_id <> $2`,
      [g.gameId, g.seatOf('empath').playerId]);
    expect(roles[0].n).toBe(0);
  });
});
