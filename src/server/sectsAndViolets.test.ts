import type { Db } from '@/server/db';
import { addNomination, undoDeath } from '@/server/day';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, reopenPrompt, setPoisonOverride } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { phoneView, revealNext } from '@/server/phone';
import { stView } from '@/server/stView';
import { saveRuling } from '@/server/storytellerRulings';
import { createTestDb } from '@/server/testDb';

let db: Db;
let game: StartedGame;
const cast = ['clockmaker', 'artist', 'seamstress', 'snakecharmer', 'savant', 'witch', 'vortox'];

beforeEach(async () => { db = await createTestDb(); });

async function play(roles: string[]) {
  game = await startedGame(db, roles, { scriptId: 'sects-and-violets' });
  await openNight(db, game.gameId);
}

async function nextNight() {
  await dawn(db, game.gameId);
  for (const seat of game.seats) await revealNext(db, seat);
  await openNight(db, game.gameId);
}

async function choose(role: string, targets: string[], characterId?: string) {
  const seat = game.seatOf(role);
  const prompt = await openPrompt(db, seat);
  if (!prompt) throw new Error('Missing prompt for ' + role);
  await submitPrompt(db, seat, { promptId: prompt.promptId, targetSeatIds: targets.map(id => game.seatOf(id).id), characterId });
}

async function row(role: string, actingAs = role) {
  const night = await nightView(db, game.gameId);
  return night.rows.find(r => r.kind === 'character' && r.seatId === game.seatOf(role).id && r.actingAs === actingAs);
}

it('gives a new Dreamer their turn the same night the Pit-Hag changes them', async () => {
  await play([...cast.slice(0, 5), 'pithag', 'vortox']);
  await nextNight();
  const seat = game.seatOf('artist');
  const old = (await openPrompt(db, seat))!;
  await choose('pithag', ['artist'], 'dreamer');
  expect(await openPrompt(db, seat)).toEqual(old);
  await saveRuling(db, game.gameId, { kind: 'roles', changes: [{ seatId: seat.id, characterId: 'dreamer', alignment: 'good' }] });
  expect((await phoneView(db, seat)).screen).toBe('reveal_ready');
  expect(await revealNext(db, seat)).toMatchObject({ characterName: 'Dreamer' });
  expect(await openPrompt(db, seat)).toMatchObject({ title: 'Whose character will you ask about?', allowSelf: false });
  await expect(submitPrompt(db, seat, { promptId: old.promptId, targetSeatIds: [game.seatOf('vortox').id] }))
    .rejects.toMatchObject({ code: 'PROMPT_CLOSED' });
  await choose('artist', ['vortox']);
  expect(await row('artist', 'dreamer')).toMatchObject({ realPrompt: true, submission: { targetSeatIds: [game.seatOf('vortox').id] } });
  const hag = await row('pithag');
  expect(hag).toMatchObject({ submission: { targetSeatIds: [seat.id], characterId: 'dreamer' }, step: { locked: true } });
  expect(hag).not.toMatchObject({ step: { automatic: true } });
  await expect(reopenPrompt(db, game.gameId, game.seatOf('pithag').id, 'dusk')).rejects.toMatchObject({ code: 'INVALID_STATE' });
  await nextNight();
  expect(await openPrompt(db, seat)).toMatchObject({ title: 'Whose character will you ask about?' });
});

it('keeps the earlier choice when the Pit-Hag creates a later-acting character', async () => {
  await play([...cast.slice(0, 5), 'pithag', 'vortox']);
  await nextNight();
  await choose('snakecharmer', ['artist']);
  await choose('pithag', ['snakecharmer'], 'dreamer');
  const seat = game.seatOf('snakecharmer');
  await saveRuling(db, game.gameId, { kind: 'roles', changes: [{ seatId: seat.id, characterId: 'dreamer', alignment: 'good' }] });
  await choose('snakecharmer', ['vortox']);
  expect(await row('snakecharmer')).toMatchObject({ submission: { targetSeatIds: [game.seatOf('artist').id] } });
  expect(await row('snakecharmer', 'dreamer')).toMatchObject({ submission: { targetSeatIds: [game.seatOf('vortox').id] } });
});

it('gives the Philosopher the borrowed prompt now and on later nights, and keeps their actual character', async () => {
  await play(['clockmaker', 'philosopher', 'dreamer', 'snakecharmer', 'savant', 'witch', 'vortox']);
  const seat = game.seatOf('philosopher');
  await choose('philosopher', [], 'dreamer');
  expect(await openPrompt(db, seat)).toMatchObject({ title: 'Whose character will you ask about?' });
  expect(await row('dreamer')).toMatchObject({ worked: false, drunkAtTurn: true });
  expect((await nightView(db, game.gameId)).impairedSeatIds).toEqual([game.seatOf('dreamer').id]);
  await choose('philosopher', ['witch']);
  expect(await row('philosopher')).toMatchObject({ submission: { characterId: 'dreamer' } });
  expect(await row('philosopher', 'dreamer')).toMatchObject({ submission: { targetSeatIds: [game.seatOf('witch').id] } });
  expect(await row('philosopher')).toMatchObject({ gainedAbility: 'dreamer' });
  expect((await stView(db, game.gameId)).seats.find(s => s.id === seat.id)).toMatchObject({
    currentCharacterId: 'philosopher', alignment: 'good', abilityCharacterId: 'dreamer',
  });
  await nextNight();
  expect(await openPrompt(db, seat)).toMatchObject({ title: 'Whose character will you ask about?' });
  expect(await row('dreamer')).toMatchObject({ worked: false });
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'demon_kill', seatId: seat.id, sourceSeatId: game.seatOf('vortox').id });
  expect(await row('dreamer')).toMatchObject({ worked: true });
  expect((await nightView(db, game.gameId)).impairedSeatIds).not.toContain(game.seatOf('dreamer').id);
  await nextNight();
  expect(await openPrompt(db, seat)).toMatchObject({ title: 'Pick the player you suspect most' });
});

it('does not give a poisoned Philosopher a working ability or make the real holder drunk', async () => {
  await play(['clockmaker', 'philosopher', 'dreamer', 'snakecharmer', 'savant', 'witch', 'vortox']);
  const seat = game.seatOf('philosopher');
  await setPoisonOverride(db, game.gameId, seat.id, true);
  await choose('philosopher', [], 'dreamer');
  expect(await row('dreamer')).toMatchObject({ worked: true });
  expect((await stView(db, game.gameId)).seats.find(s => s.id === seat.id)?.abilityCharacterId).toBeUndefined();
  await nextNight();
  expect(await openPrompt(db, seat)).toMatchObject({ title: 'Pick the player you suspect most' });
});

it('keeps a Vigormortis victim’s Minion ability while the Demon lives, without resurrecting them', async () => {
  await play([...cast.slice(0, 6), 'vigormortis']);
  const witch = game.seatOf('witch');
  const demon = game.seatOf('vigormortis');
  await nextNight();
  await choose('vigormortis', ['witch']);
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'demon_kill', seatId: witch.id, sourceSeatId: demon.id });
  await nextNight();
  expect(await phoneView(db, witch)).toMatchObject({ life: { dead: true } });
  expect(await openPrompt(db, witch)).toMatchObject({ title: 'Whom will you curse?' });
  await choose('witch', ['clockmaker']);
  expect(await row('witch')).toMatchObject({ realPrompt: true, submission: { targetSeatIds: [game.seatOf('clockmaker').id] } });
  await dawn(db, game.gameId);
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'other', seatId: demon.id });
  await openNight(db, game.gameId);
  expect(await openPrompt(db, witch)).toMatchObject({ title: 'Pick the player you suspect most' });
  expect(await row('witch')).toBeUndefined();
});

it('preserves the borrowed choice, the charm and the new Demon’s attack as separate turns', async () => {
  await play(['clockmaker', 'philosopher', 'dreamer', 'seamstress', 'savant', 'witch', 'vortox']);
  const philosopher = game.seatOf('philosopher');
  const demon = game.seatOf('vortox');
  await choose('philosopher', []);
  await nextNight();
  await choose('philosopher', [], 'snakecharmer');
  await choose('philosopher', ['vortox']);
  expect(await revealNext(db, philosopher)).toMatchObject({ characterName: 'Vortox' });
  expect(await revealNext(db, demon)).toMatchObject({ characterName: 'Philosopher' });
  expect(await openPrompt(db, demon)).toBeNull();
  expect(await openPrompt(db, philosopher)).toMatchObject({ title: 'Whom will you attack?' });
  await choose('philosopher', ['savant']);
  expect(await row('philosopher')).toMatchObject({ submission: { characterId: 'snakecharmer' } });
  expect(await row('philosopher', 'snakecharmer')).toMatchObject({ submission: { targetSeatIds: [demon.id] } });
  expect(await row('philosopher', 'vortox')).toMatchObject({ submission: { targetSeatIds: [game.seatOf('savant').id] } });
  await nextNight();
  expect(await row('vortox', 'philosopher')).toMatchObject({ worked: false, poisonedBy: 'philosopher' });
  expect((await stView(db, game.gameId)).seats.find(s => s.id === philosopher.id)?.abilityCharacterId).toBeUndefined();
});

it('lets the Storyteller choose a killed Minion’s neighbouring Townsfolk and follows that side through role changes', async () => {
  await play([...cast.slice(0, 6), 'vigormortis']);
  const witch = game.seatOf('witch');
  const demon = game.seatOf('vigormortis');
  const savant = game.seatOf('savant');
  const clockmaker = game.seatOf('clockmaker');
  await nextNight();
  await choose('vigormortis', ['witch']);
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'demon_kill', seatId: witch.id, sourceSeatId: demon.id });
  const choice = (await stView(db, game.gameId)).seats.find(s => s.id === witch.id)?.deathChoice;
  expect(choice).toMatchObject({ effect: 'poisoned', targets: [savant.id, clockmaker.id], targetSeatId: null });
  await expect(saveRuling(db, game.gameId, { kind: 'death_effect', seatId: witch.id, targetSeatId: game.seatOf('artist').id }))
    .rejects.toMatchObject({ code: 'INVALID_TARGETS' });
  await saveRuling(db, game.gameId, { kind: 'death_effect', seatId: witch.id, targetSeatId: savant.id });
  await dawn(db, game.gameId);
  expect((await stView(db, game.gameId)).day?.impairedSeatIds).toEqual([savant.id]);
  await saveRuling(db, game.gameId, { kind: 'roles', changes: [{ seatId: savant.id, characterId: 'barber', alignment: 'good' }] });
  expect((await stView(db, game.gameId)).day?.impairedSeatIds).toEqual([game.seatOf('snakecharmer').id]);
  await openNight(db, game.gameId);
  expect(await row('snakecharmer')).toMatchObject({ poisonedBy: 'vigormortis', worked: false });
  await setPoisonOverride(db, game.gameId, demon.id, true);
  expect(await row('snakecharmer')).toMatchObject({ poisonedBy: null, worked: true });
  await setPoisonOverride(db, game.gameId, demon.id, null);
  await choose('snakecharmer', ['vigormortis']);
  expect((await stView(db, game.gameId)).seats.find(s => s.id === demon.id)?.currentCharacterId).toBe('vigormortis');
  await dawn(db, game.gameId);
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'other', seatId: demon.id });
  expect((await stView(db, game.gameId)).day?.impairedSeatIds).toEqual([]);
});

it('applies the Sweetheart’s lasting drunkenness and removes it when the death is undone', async () => {
  await play(['clockmaker', 'artist', 'snakecharmer', 'savant', 'sweetheart', 'witch', 'fanggu']);
  const outsider = game.seatOf('sweetheart');
  const charmer = game.seatOf('snakecharmer');
  await dawn(db, game.gameId);
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'other', seatId: outsider.id });
  const dead = (await stView(db, game.gameId)).seats.find(s => s.id === outsider.id)!;
  expect(dead.deathChoice).toMatchObject({ effect: 'drunk', targetSeatId: null });
  await saveRuling(db, game.gameId, { kind: 'death_effect', seatId: outsider.id, targetSeatId: charmer.id });
  expect((await stView(db, game.gameId)).day?.impairedSeatIds).toEqual([charmer.id]);
  await undoDeath(db, game.gameId, dead.undoableDeathId!);
  expect((await stView(db, game.gameId)).day?.impairedSeatIds).toEqual([]);
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'other', seatId: outsider.id });
  await saveRuling(db, game.gameId, { kind: 'death_effect', seatId: outsider.id, targetSeatId: charmer.id });
  await openNight(db, game.gameId);
  expect((await stView(db, game.gameId)).night?.impairedSeatIds).toEqual([charmer.id]);
  await choose('snakecharmer', ['fanggu']);
  expect(await row('snakecharmer')).toMatchObject({ worked: false });
  expect((await stView(db, game.gameId)).seats.find(s => s.id === charmer.id)?.currentCharacterId).toBe('snakecharmer');
  await nextNight();
  expect(await row('snakecharmer')).toMatchObject({ worked: false });
});

it('shows the Sage’s death reading only for a Demon attack', async () => {
  await play(['clockmaker', 'artist', 'snakecharmer', 'savant', 'sage', 'witch', 'vortox']);
  await nextNight();
  const sage = game.seatOf('sage');
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'ability', seatId: sage.id, sourceSeatId: game.seatOf('witch').id });
  expect(await row('sage')).not.toMatchObject({ demonDeathReading: true });
  await undoDeath(db, game.gameId, (await stView(db, game.gameId)).seats.find(s => s.id === sage.id)!.undoableDeathId!);
  await choose('vortox', ['sage']);
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'demon_kill', seatId: sage.id, sourceSeatId: game.seatOf('vortox').id });
  expect(await row('sage')).toMatchObject({ diedTonight: true, demonDeathReading: true });
  expect(await phoneView(db, sage)).toMatchObject({ life: { dead: false } });
});

it('carries the curse and claim into the day and warns when the Vortox has no execution', async () => {
  await play(['clockmaker', 'dreamer', 'artist', 'savant', 'seamstress', 'juggler', 'oracle', 'witch', 'cerenovus', 'vortox']);
  await choose('witch', ['artist']);
  await choose('cerenovus', ['oracle'], 'savant');
  await dawn(db, game.gameId);
  const day = (await stView(db, game.gameId)).day!;
  expect(day.noExecutionWarning).toBe('vortox');
  expect(day.nightChoices).toEqual(expect.arrayContaining([
    { kind: 'curse', seatId: game.seatOf('witch').id, targetSeatId: game.seatOf('artist').id },
    { kind: 'claim', seatId: game.seatOf('cerenovus').id, targetSeatId: game.seatOf('oracle').id, characterId: 'savant' },
  ]));
  await addNomination(db, game.gameId, game.seatOf('artist').id, game.seatOf('witch').id);
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'ability', seatId: game.seatOf('artist').id, sourceSeatId: game.seatOf('witch').id });
  expect((await stView(db, game.gameId)).day?.nominations).toHaveLength(1);
  await saveRuling(db, game.gameId, { kind: 'execution', seatId: game.seatOf('oracle').id, sourceSeatId: game.seatOf('cerenovus').id });
  expect((await stView(db, game.gameId)).day?.noExecutionWarning).toBeUndefined();
  await openNight(db, game.gameId);
  await dawn(db, game.gameId);
  expect((await stView(db, game.gameId)).day?.nightChoices).toBeUndefined();
});

it('marks the two nearest Townsfolk across the seat boundary and moves the poison with a role change', async () => {
  await play(['dreamer', 'clockmaker', 'artist', 'snakecharmer', 'seamstress', 'witch', 'nodashii']);
  expect(await row('dreamer')).toMatchObject({ poisonedBy: 'nodashii', worked: false });
  expect(await row('seamstress')).toMatchObject({ poisonedBy: 'nodashii', worked: false });
  expect(await row('clockmaker')).toMatchObject({ worked: true });
  await dawn(db, game.gameId);
  await saveRuling(db, game.gameId, { kind: 'roles', changes: [{ seatId: game.seatOf('dreamer').id, characterId: 'barber', alignment: 'good' }] });
  expect((await stView(db, game.gameId)).day?.impairedSeatIds.sort()).toEqual([game.seatOf('clockmaker').id, game.seatOf('seamstress').id].sort());
  await saveRuling(db, game.gameId, { kind: 'death', cause: 'other', seatId: game.seatOf('nodashii').id });
  expect((await stView(db, game.gameId)).day?.impairedSeatIds).toEqual([]);
});

it('shows a poisoned neighbour in the grimoire even when that player has no night turn', async () => {
  await play(['artist', 'clockmaker', 'dreamer', 'snakecharmer', 'seamstress', 'witch', 'nodashii']);
  expect(await row('artist')).toBeUndefined();
  const night = (await stView(db, game.gameId)).night!;
  expect(night.impairedSeatIds.sort()).toEqual([game.seatOf('artist').id, game.seatOf('seamstress').id].sort());
});
