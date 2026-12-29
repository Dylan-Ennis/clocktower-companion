import type { Db } from '@/server/db';
import { dayView, undoDeath } from '@/server/day';
import { createGame, joinGame, listSeats } from '@/server/games';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { saveOverride, type Override } from '@/server/overrides';
import { phoneView, revealNext } from '@/server/phone';
import { saveSetup, startGame } from '@/server/setup';
import { confirmStep, undoGenericStep } from '@/server/steps';
import { stView } from '@/server/stView';
import { tableView } from '@/server/table';
import { createTestDb } from '@/server/testDb';

const TB = ['chef', 'fortuneteller', 'monk', 'saint', 'poisoner', 'imp'];
const SNV = ['philosopher', 'eviltwin', 'flowergirl', 'mutant', 'barber', 'fanggu'];
let db: Db;
let g: StartedGame;

beforeEach(async () => { db = await createTestDb(); });

const id = (role: string) => g.seatOf(role).id;
const phaseNow = async () => (await stView(db, g.gameId)).game.currentPhase;
const override = async (o: Override) => saveOverride(db, g.gameId, o, await phaseNow());
const seat = async (role: string) => (await stView(db, g.gameId)).seats.find(s => s.id === id(role))!;
const tableDead = async (role: string) => (await tableView(db, g.gameId)).seats.find(s => s.seatNumber === g.seatOf(role).seatNumber)!.dead;
const log = async () => (await db.query<{ phase: string | null; actor: string; at: Date; payload: Record<string, unknown> }>(
  "select phase, actor, at, payload from events where game_id = $1 and type = 'storyteller_override' order by id", [g.gameId])).rows;
async function card(role: string) { return revealNext(db, g.seatOf(role)); }
async function clear() { for (const s of g.seats) while (await revealNext(db, s)); }
async function toDay() { await openNight(db, g.gameId); await dawn(db, g.gameId); await clear(); }
async function choose(role: string, targets: string[]) {
  const p = (await openPrompt(db, g.seatOf(role)))!;
  await submitPrompt(db, g.seatOf(role), { promptId: p.promptId, targetSeatIds: targets.map(id) });
}
async function row(role: string) {
  return (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.seatId === id(role));
}

describe('dead or alive', () => {
  beforeEach(async () => { g = await startedGame(db, TB); });

  test('works both ways by day, even for a death from an earlier phase, and logs each change', async () => {
    await toDay();
    const rings = await override({ kind: 'life', seatId: id('chef'), alive: false });
    expect(rings.ring).toEqual(expect.arrayContaining(g.seats.map(s => s.channelKey)));
    expect(await tableDead('chef')).toBe(true);
    await toDay();
    await override({ kind: 'life', seatId: id('chef'), alive: true });
    expect(await tableDead('chef')).toBe(false);
    expect(await seat('chef')).toMatchObject({ isAlive: true, undoableDeathId: null });
    await toDay();
    expect(await seat('chef')).toMatchObject({ isAlive: true });
    expect((await log()).map(e => ({ phase: e.phase, actor: e.actor, payload: e.payload }))).toEqual([
      { phase: 'D1', actor: 'st', payload: { field: 'life', seatId: id('chef'), playerId: g.seatOf('chef').playerId, old: 'alive', new: 'dead' } },
      { phase: 'D2', actor: 'st', payload: { field: 'life', seatId: id('chef'), playerId: g.seatOf('chef').playerId, old: 'dead', new: 'alive' } },
    ]);
    expect((await log())[0].at).toBeTruthy();
  });

  test('can go back and forth inside one phase', async () => {
    await toDay();
    for (const alive of [false, true, false, true]) {
      await override({ kind: 'life', seatId: id('chef'), alive });
      expect(await tableDead('chef')).toBe(!alive);
    }
    expect((await dayView(db, g.gameId))!.deathsToday).toEqual([]);
  });

  test('saying what is already so changes and logs nothing', async () => {
    expect(await override({ kind: 'life', seatId: id('chef'), alive: true })).toEqual({ ring: [] });
    expect(await log()).toEqual([]);
  });

  test('at night the phones show it at once, and the turn goes and comes back', async () => {
    await toDay();
    await openNight(db, g.gameId);
    await override({ kind: 'life', seatId: id('monk'), alive: false });
    expect(await tableDead('monk')).toBe(true);
    expect((await phoneView(db, g.seatOf('monk')))).toMatchObject({ life: { dead: true } });
    expect((await openPrompt(db, g.seatOf('monk')))!.title).toMatch(/suspect/);
    // It is no death of tonight: there is no quick undo, which would leave the phones wrong.
    const { undoableDeathId } = await seat('monk');
    expect(undoableDeathId).toBeNull();
    const { rows: [d] } = await db.query<{ id: string }>('select id from deaths where game_id = $1', [g.gameId]);
    await expect(undoDeath(db, g.gameId, d.id)).rejects.toThrow();
    await override({ kind: 'life', seatId: id('monk'), alive: true });
    expect(await tableDead('monk')).toBe(false);
    expect((await openPrompt(db, g.seatOf('monk')))!.title).not.toMatch(/suspect/);
    await dawn(db, g.gameId);
    expect((await dayView(db, g.gameId))!.diedLastNightSeatIds).toEqual([]);
  });

  test('before Dusk on night 1 the phones show it too', async () => {
    await override({ kind: 'life', seatId: id('chef'), alive: false });
    expect(await tableDead('chef')).toBe(true);
  });

  test('marking the Demon dead changes nobody else', async () => {
    await toDay();
    await override({ kind: 'life', seatId: id('imp'), alive: false });
    const v = await stView(db, g.gameId);
    expect(v.seats.map(s => s.currentCharacterId)).toEqual(TB);
    expect(v.game.status).toBe('in_progress');
  });

  test('refuses when the phase has moved on, after the end, and for a stranger seat', async () => {
    await expect(saveOverride(db, g.gameId, { kind: 'life', seatId: id('chef'), alive: false }, 'D1')).rejects.toThrow(/phase changed/);
    await expect(override({ kind: 'life', seatId: 'nope', alive: false })).rejects.toThrow();
    await db.query("update games set status = 'ended' where id = $1", [g.gameId]);
    await expect(override({ kind: 'life', seatId: id('chef'), alive: false })).rejects.toThrow();
  });
});

test('a player killed tonight and brought back stays alive through dawn and a later undo', async () => {
  g = await startedGame(db, SNV, { scriptId: 'sects-and-violets' });
  await openNight(db, g.gameId);
  const twin = (await row('eviltwin'))!.step!;
  const pick = twin.choices.find(c => c.kind === 'pick_twin');
  if (pick?.kind !== 'pick_twin') throw new Error('no twin choice');
  await confirmStep(db, g.gameId, { seatId: id('eviltwin'), result: { ...twin.prefill, infoFor: pick.twins[0].infoFor } });
  await dawn(db, g.gameId);
  await openNight(db, g.gameId);
  await choose('fanggu', ['philosopher']);
  await confirmStep(db, g.gameId, { seatId: id('fanggu'), result: (await row('fanggu'))!.step!.prefill });
  expect((await seat('philosopher')).isAlive).toBe(false);
  await override({ kind: 'life', seatId: id('philosopher'), alive: true });
  expect(await seat('philosopher')).toMatchObject({ isAlive: true });
  await undoGenericStep(db, g.gameId, id('fanggu'));
  expect(await seat('philosopher')).toMatchObject({ isAlive: true });
  await confirmStep(db, g.gameId, { seatId: id('fanggu'), result: (await row('fanggu'))!.step!.prefill });
  expect(await seat('philosopher')).toMatchObject({ isAlive: false });
  await override({ kind: 'life', seatId: id('philosopher'), alive: true });
  await dawn(db, g.gameId);
  expect(await seat('philosopher')).toMatchObject({ isAlive: true });
  expect((await dayView(db, g.gameId))!.diedLastNightSeatIds).toEqual([]);
});

test('a player marked dead during setup starts night 1 dead', async () => {
  g = await startedGame(db, TB);
  const again = await createGame(db, { groupId: g.groupId, scriptId: 'trouble-brewing', playerCount: 6, storyteller: { newName: 'ST2' }, isPractice: true });
  for (let i = 0; i < 6; i++) await joinGame(db, { roomCode: again.roomCode, player: { newName: `Q${i}` } });
  const seats = await listSeats(db, again.gameId);
  await saveOverride(db, again.gameId, { kind: 'life', seatId: seats[0].id, alive: false }, null);
  await saveOverride(db, again.gameId, { kind: 'life', seatId: seats[1].id, alive: false }, null);
  await saveOverride(db, again.gameId, { kind: 'life', seatId: seats[1].id, alive: true }, null);
  expect((await tableView(db, again.gameId)).seats.map(s => s.dead)).toEqual([true, false, false, false, false, false]);
  await expect(saveOverride(db, again.gameId, { kind: 'ghost_vote', seatId: seats[0].id, used: true }, null)).rejects.toThrow(/start/i);
  await saveSetup(db, again.gameId, {
    assignments: seats.map((s, i) => ({ seatId: s.id, characterId: ['chef', 'empath', 'monk', 'saint', 'poisoner', 'imp'][i] })),
    bluffs: ['mayor', 'virgin', 'soldier'], drunkShownCharacterId: null, redHerringSeatId: null,
  });
  await startGame(db, again.gameId);
  const { rows: [p] } = await db.query<{ alive_count_at_start: number }>('select alive_count_at_start from phases where game_id = $1', [again.gameId]);
  expect(p.alive_count_at_start).toBe(5);
  expect((await tableView(db, again.gameId)).seats[0].dead).toBe(true);
  await openNight(db, again.gameId);
  expect((await tableView(db, again.gameId)).seats[0].dead).toBe(true);
  await dawn(db, again.gameId);
  expect((await tableView(db, again.gameId)).seats.map(s => s.dead)).toEqual([true, false, false, false, false, false]);
  expect((await dayView(db, again.gameId))!.diedLastNightSeatIds).toEqual([]);
});

describe('role', () => {
  beforeEach(async () => { g = await startedGame(db, TB); });

  test('changes a dead player on Trouble Brewing, tells only them, and logs old and new', async () => {
    await toDay();
    await override({ kind: 'life', seatId: id('chef'), alive: false });
    const rings = await override({ kind: 'role', seatId: id('chef'), characterId: 'empath', alignment: 'evil' });
    expect(rings.ring).not.toContain(g.seatOf('monk').channelKey);
    expect(await seat('chef')).toMatchObject({ currentCharacterId: 'empath', alignment: 'evil', isAlive: false });
    expect(await card('chef')).toMatchObject({ kind: 'info', text: expect.stringContaining('You are now the Empath. You are evil.') });
    expect(await card('monk')).toBeNull();
    expect((await log()).at(-1)!.payload).toMatchObject({
      field: 'role', old: { characterId: 'chef', alignment: 'good', shownCharacterId: null }, new: { characterId: 'empath', alignment: 'evil', shownCharacterId: null },
    });
    const { rows } = await db.query('select cause from role_changes where game_id = $1', [g.gameId]);
    expect(rows).toEqual([{ cause: 'other' }]);
  });

  test('at night the new character gets the turn, unless the old one has already chosen', async () => {
    await toDay();
    await openNight(db, g.gameId);
    await override({ kind: 'role', seatId: id('chef'), characterId: 'butler', alignment: 'good' });
    expect(await row('chef')).toMatchObject({ actingAs: 'butler' });
    await choose('chef', ['saint']);
    await choose('monk', ['chef']);
    await override({ kind: 'role', seatId: id('monk'), characterId: 'empath', alignment: 'good' });
    expect(await row('monk')).toMatchObject({ actingAs: 'monk' });
    expect(await seat('monk')).toMatchObject({ currentCharacterId: 'empath' });
  });

  test('the Drunk is told only the role they think they are, which can be changed', async () => {
    await toDay();
    await expect(override({ kind: 'role', seatId: id('chef'), characterId: 'drunk', alignment: 'good' })).rejects.toThrow(/thinks/);
    await override({ kind: 'role', seatId: id('chef'), characterId: 'drunk', alignment: 'good', shownCharacterId: 'empath' });
    expect(JSON.stringify(await card('chef'))).toMatch(/Empath/);
    await override({ kind: 'role', seatId: id('chef'), characterId: 'drunk', alignment: 'good', shownCharacterId: 'virgin' });
    const told = JSON.stringify(await card('chef'));
    expect(told).toMatch(/Virgin/);
    expect(told).not.toMatch(/Drunk/i);
    expect(await seat('chef')).toMatchObject({ drunkShownCharacterId: 'virgin' });
    await override({ kind: 'role', seatId: id('chef'), characterId: 'chef', alignment: 'good' });
    expect(await seat('chef')).toMatchObject({ drunkShownCharacterId: null });
  });

  test('refuses a character that is not on the script', async () => {
    await expect(override({ kind: 'role', seatId: id('chef'), characterId: 'fanggu', alignment: 'evil' })).rejects.toThrow(/script/);
  });
});

describe('attached states', () => {
  test('poisoned and drunk last until taken off, and never reach the player', async () => {
    g = await startedGame(db, TB);
    await toDay();
    const conditions = async () => ((await stView(db, g.gameId)).day?.conditions ?? (await nightView(db, g.gameId)).conditions ?? {})[id('chef')] ?? [];
    for (const condition of ['poisoned', 'drunk'] as const) {
      const rings = await override({ kind: 'condition', seatId: id('chef'), condition, on: true });
      expect(rings.ring).not.toContain(g.seatOf('chef').channelKey);
      expect(await conditions()).toEqual([{ kind: condition, by: null, bySeatId: null }]);
      await toDay();
      expect(await conditions()).toHaveLength(1);
      await override({ kind: 'condition', seatId: id('chef'), condition, on: false });
      expect(await conditions()).toEqual([]);
      await openNight(db, g.gameId);
      expect(await conditions()).toEqual([]);
      await override({ kind: 'condition', seatId: id('chef'), condition, on: true });
      expect(await conditions()).toHaveLength(1);
      await override({ kind: 'condition', seatId: id('chef'), condition, on: false });
      expect(await conditions()).toEqual([]);
      await dawn(db, g.gameId);
      await clear();
    }
    expect((await log())[0].payload).toMatchObject({ field: 'poisoned', old: false, new: true });
  });

  test('can be put on and taken off before the first Dusk', async () => {
    g = await startedGame(db, TB);
    const conditions = async () => (await nightView(db, g.gameId)).conditions?.[id('chef')];
    await override({ kind: 'condition', seatId: id('chef'), condition: 'poisoned', on: true });
    expect(await conditions()).toHaveLength(1);
    await openNight(db, g.gameId);
    expect(await conditions()).toHaveLength(1);
    await override({ kind: 'condition', seatId: id('chef'), condition: 'poisoned', on: false });
    expect(await conditions()).toBeUndefined();
  });

  test("takes a Poisoner's poison off, by night and by day", async () => {
    g = await startedGame(db, TB);
    await openNight(db, g.gameId);
    await choose('poisoner', ['chef']);
    await override({ kind: 'condition', seatId: id('chef'), condition: 'poisoned', on: false });
    expect((await nightView(db, g.gameId)).conditions?.[id('chef')]).toBeUndefined();
    await dawn(db, g.gameId);
    await openNight(db, g.gameId);
    await choose('poisoner', ['chef']);
    await dawn(db, g.gameId);
    expect((await dayView(db, g.gameId))!.conditions![id('chef')]).toHaveLength(1);
    await override({ kind: 'condition', seatId: id('chef'), condition: 'poisoned', on: false });
    expect((await dayView(db, g.gameId))!.conditions![id('chef')]).toBeUndefined();
    const { rows } = await db.query<{ phase: string; ends_phase: string }>("select phase, ends_phase from status_effects where game_id = $1 and effect = 'poisoned'", [g.gameId]);
    expect(rows).toEqual([{ phase: 'N2', ends_phase: 'N2' }]);
  });

  test('says so when a condition comes from the role itself', async () => {
    g = await startedGame(db, ['chef', 'monk', 'slayer', 'drunk', 'butler', 'baron', 'imp'], { drunkShown: 'empath' });
    await toDay();
    await expect(override({ kind: 'condition', seatId: id('drunk'), condition: 'drunk', on: false })).rejects.toThrow(/role/);
    expect(await log()).toEqual([]);
  });

  test('moves the red herring and the ghost vote', async () => {
    g = await startedGame(db, TB);
    await toDay();
    await override({ kind: 'red_herring', seatId: id('saint') });
    expect((await stView(db, g.gameId)).setup!.redHerringSeatId).toBe(id('saint'));
    expect((await log())[0].payload).toMatchObject({ field: 'red_herring', old: id('chef'), new: id('saint') });
    await expect(override({ kind: 'ghost_vote', seatId: id('chef'), used: true })).rejects.toThrow(/dead/);
    await override({ kind: 'life', seatId: id('chef'), alive: false });
    await override({ kind: 'ghost_vote', seatId: id('chef'), used: true });
    expect(await seat('chef')).toMatchObject({ ghostVoteUsed: true });
  });

  test('pairs, moves and ends the twins by day, tells both, and leaves everyone else out', async () => {
    g = await startedGame(db, SNV, { scriptId: 'sects-and-violets' });
    await openNight(db, g.gameId);
    const step = (await row('eviltwin'))!.step!;
    const pick = step.choices.find(c => c.kind === 'pick_twin');
    if (pick?.kind !== 'pick_twin') throw new Error('no twin choice');
    await confirmStep(db, g.gameId, { seatId: id('eviltwin'), result: { ...step.prefill, infoFor: pick.twins.find(t => t.seatId === id('philosopher'))!.infoFor } });
    await dawn(db, g.gameId);
    await clear();
    await override({ kind: 'twin', seatId: id('eviltwin'), otherSeatId: id('mutant') });
    expect((await dayView(db, g.gameId))!.twins).toMatchObject({ evilSeatId: id('eviltwin'), goodSeatId: id('mutant') });
    expect((await seat('mutant')).goodTwin).toEqual({ withSeatId: id('eviltwin'), current: true });
    expect((await seat('philosopher')).goodTwin).toMatchObject({ current: false });
    expect(JSON.stringify(await card('eviltwin'))).toContain(`P${g.seatOf('mutant').seatNumber}, the Mutant`);
    expect(JSON.stringify(await card('mutant'))).toContain('You are the good twin');
    expect(JSON.stringify(await card('philosopher'))).toContain('no longer');
    expect(await card('barber')).toBeNull();
    await expect(override({ kind: 'twin', seatId: id('eviltwin'), otherSeatId: id('fanggu') })).rejects.toThrow(/opposite/);
    await override({ kind: 'twin', seatId: id('eviltwin'), otherSeatId: null });
    expect((await dayView(db, g.gameId))!.twins).toBeUndefined();
    expect((await seat('mutant')).goodTwin).toMatchObject({ current: false });
    expect((await log()).map(e => [e.payload.old, e.payload.new])).toEqual([[id('philosopher'), id('mutant')], [id('mutant'), null]]);
    await expect(override({ kind: 'twin', seatId: id('mutant'), otherSeatId: id('barber') })).rejects.toThrow(/Evil Twin/);
  });
});
