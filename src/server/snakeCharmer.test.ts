import { POST as answer } from '@/app/api/games/[gameId]/prompt/route';
import type { Db } from '@/server/db';
import { loadCarriedEffects } from '@/server/effects';
import { endGame } from '@/server/endGame';
import { exportGroup } from '@/server/export';
import { cookieNames } from '@/server/http';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, nightView, reopenPrompt, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { phoneView, revealNext } from '@/server/phone';
import { stView } from '@/server/stView';
import { confirmStep, undoGenericStep } from '@/server/steps';
import { saveRuling, storytellerThread } from '@/server/storytellerRulings';
import { createTestDb } from '@/server/testDb';
import { applyTravellerAbility } from '@/server/travellerAbilities';
import { addTraveller } from '@/server/travellers';

const cast = ['snakecharmer', 'monk', 'chef', 'artist', 'empath', 'spy', 'imp'];
let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  (globalThis as { __ccDb?: Promise<Db> }).__ccDb = Promise.resolve(db);
});

afterEach(() => {
  delete (globalThis as { __ccDb?: Promise<Db> }).__ccDb;
});

async function custom(roles = cast, drunkShown?: string) {
  const game = await startedGame(db, roles, {
    scriptId: 'custom', customRoleIds: [...new Set([...roles, 'librarian', 'mayor', 'ravenkeeper', 'clockmaker', 'barista', ...(drunkShown ? [drunkShown] : [])])],
    playMode: 'online', drunkShown,
  });
  await openNight(db, game.gameId);
  return game;
}

async function choose(game: StartedGame, role: string, target: string) {
  const seat = game.seatOf(role);
  const prompt = await openPrompt(db, seat);
  if (!prompt) throw new Error('Expected an open prompt for ' + role);
  return submitPrompt(db, seat, { promptId: prompt.promptId, targetSeatIds: [game.seatOf(target).id] });
}

async function checkRoles(game: StartedGame, swapped: boolean) {
  const view = await stView(db, game.gameId);
  expect(view.seats.find(s => s.id === game.seatOf('snakecharmer').id)).toMatchObject({
    currentCharacterId: swapped ? 'imp' : 'snakecharmer', alignment: swapped ? 'evil' : 'good',
  });
  expect(view.seats.find(s => s.id === game.seatOf('imp').id)).toMatchObject({
    currentCharacterId: swapped ? 'snakecharmer' : 'imp', alignment: swapped ? 'good' : 'evil',
  });
}

it('swaps a Custom Imp and Snake Charmer on the phone submission, privately and only once', async () => {
  const game = await custom();
  const snake = game.seatOf('snakecharmer');
  const imp = game.seatOf('imp');
  const prompt = await openPrompt(db, snake);
  const send = () => answer(new Request('http://test/prompt', {
    method: 'POST',
    headers: { cookie: cookieNames.seat(game.gameId) + '=' + game.seatTokens.get(snake.id), 'content-type': 'application/json' },
    body: JSON.stringify({ promptId: prompt!.promptId, targetSeatIds: [imp.id] }),
  }), { params: Promise.resolve({ gameId: game.gameId }) });
  const response = await send();
  expect(await response.json()).toEqual({ ok: true });
  await checkRoles(game, true);
  expect((await send()).ok).toBe(false);
  const { rows } = await db.query('select player_id, from_character_id, to_character_id from role_changes where game_id = $1', [game.gameId]);
  expect(rows).toHaveLength(2);
  expect(rows).toContainEqual({ player_id: snake.playerId, from_character_id: 'snakecharmer', to_character_id: 'imp' });
  expect(rows).toContainEqual({ player_id: imp.playerId, from_character_id: 'imp', to_character_id: 'snakecharmer' });
  const view = await nightView(db, game.gameId);
  const row = view.rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === 'snakecharmer')!;
  expect(row.step?.confirmed?.roleChanges).toHaveLength(2);
  await expect(reopenPrompt(db, game.gameId, snake.id, 'dusk')).rejects.toMatchObject({ code: 'INVALID_STATE' });
  await expect(undoGenericStep(db, game.gameId, snake.id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  await expect(confirmStep(db, game.gameId, { seatId: snake.id, result: row.step!.prefill })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  expect(await storytellerThread(db, game.gameId, snake.id)).toMatchObject([{ body: 'Your character is now Imp. Your alignment is evil.' }]);
  expect(await storytellerThread(db, game.gameId, imp.id)).toMatchObject([{ body: 'Your character is now Snake Charmer. Your alignment is good.' }]);
  expect(await storytellerThread(db, game.gameId, game.seatOf('spy').id)).toEqual([]);
  expect((await phoneView(db, snake)).screen).toBe('reveal_ready');
  expect((await phoneView(db, imp)).screen).toBe('reveal_ready');
  const demonCard = await revealNext(db, snake);
  expect(demonCard).toMatchObject({ kind: 'role_reminder', characterName: 'Imp', team: 'demon' });
  expect(demonCard).not.toHaveProperty('teamInfo');
  expect(await revealNext(db, imp)).toMatchObject({ kind: 'role_reminder', characterName: 'Snake Charmer', team: 'townsfolk' });
  expect(await revealNext(db, snake)).toBeNull();
  expect(await revealNext(db, imp)).toBeNull();
  expect(await revealNext(db, game.seatOf('spy'))).toBeNull();
  expect(await openPrompt(db, snake)).toBeNull();
  expect(await openPrompt(db, imp)).toBeNull();
  await dawn(db, game.gameId);
  expect(await loadCarriedEffects(db, game.gameId, 'N2')).toContainEqual(expect.objectContaining({
    seatId: imp.id, effect: 'poisoned', sourceCharacterId: 'snakecharmer',
  }));
  await openNight(db, game.gameId);
  expect((await openPrompt(db, snake))?.title).toMatch(/kill/i);
  expect((await openPrompt(db, imp))?.title).toBe('Whom will you charm?');
  await choose(game, 'imp', 'snakecharmer');
  await checkRoles(game, true);
  const next = await nightView(db, game.gameId);
  expect(next.rows.find(r => r.kind === 'character' && r.actingAs === 'snakecharmer')).toMatchObject({
    seatId: imp.id, worked: false, poisonedBy: 'snakecharmer',
  });
  await dawn(db, game.gameId);
  expect((await stView(db, game.gameId)).day?.impairedSeatIds).toContain(imp.id);
});

it('lets only the new Imp make the kill choice on the night of a swap', async () => {
  const game = await custom();
  const snake = game.seatOf('snakecharmer');
  const imp = game.seatOf('imp');
  await choose(game, 'snakecharmer', 'chef');
  await dawn(db, game.gameId);
  await revealNext(db, snake);
  await revealNext(db, imp);
  await openNight(db, game.gameId);
  const oldPrompt = await openPrompt(db, imp);
  expect(oldPrompt?.title).toBe('Choose a player to kill');
  await choose(game, 'snakecharmer', 'imp');
  await checkRoles(game, true);
  expect(await openPrompt(db, imp)).toBeNull();
  await expect(submitPrompt(db, imp, { promptId: oldPrompt!.promptId, targetSeatIds: [game.seatOf('chef').id] }))
    .rejects.toMatchObject({ code: 'PROMPT_CLOSED' });
  expect(await revealNext(db, snake)).toMatchObject({ kind: 'role_reminder', characterName: 'Imp' });
  expect(await revealNext(db, imp)).toMatchObject({ kind: 'role_reminder', characterName: 'Snake Charmer' });
  expect((await openPrompt(db, snake))?.title).toBe('Choose a player to kill');
  expect((await nightView(db, game.gameId)).progress.waitingOnSeatIds).toContain(snake.id);
  await choose(game, 'snakecharmer', 'chef');
  const view = await nightView(db, game.gameId);
  const kill = view.rows.find(row => row.kind === 'character' && row.seatId === snake.id && row.actingAs === 'imp');
  expect(kill).toMatchObject({
    submission: { targetSeatIds: [game.seatOf('chef').id] },
    kill: { suggestion: { outcome: 'kill_succeeded', diedSeatId: game.seatOf('chef').id } },
  });
  expect(view.rows.some(row => row.kind === 'character' && row.seatId === imp.id && row.actingAs === 'imp')).toBe(false);
  await reopenPrompt(db, game.gameId, snake.id, 'after_swap');
  await checkRoles(game, true);
  await choose(game, 'snakecharmer', 'chef');
  await confirmKill(db, game.gameId, { outcome: 'kill_succeeded', diedSeatId: game.seatOf('chef').id, newImpSeatId: null });
  await dawn(db, game.gameId);
  expect((await stView(db, game.gameId)).seats.find(s => s.id === game.seatOf('chef').id)?.isAlive).toBe(false);
});

it('cancels the old Imp’s kill if it was confirmed before the Snake Charmer chose', async () => {
  const game = await custom();
  await choose(game, 'snakecharmer', 'chef');
  await dawn(db, game.gameId);
  await openNight(db, game.gameId);
  await choose(game, 'imp', 'chef');
  await confirmKill(db, game.gameId, { outcome: 'kill_succeeded', diedSeatId: game.seatOf('chef').id, newImpSeatId: null });
  await choose(game, 'snakecharmer', 'imp');
  await checkRoles(game, true);
  const view = await stView(db, game.gameId);
  expect(view.seats.find(s => s.id === game.seatOf('chef').id)?.isAlive).toBe(true);
  expect(await openPrompt(db, game.seatOf('imp'))).toBeNull();
  expect((await openPrompt(db, game.seatOf('snakecharmer')))?.title).toBe('Choose a player to kill');
});

it('keeps the original Imp’s prompt after a miss without revealing the choice', async () => {
  const game = await custom();
  await choose(game, 'snakecharmer', 'chef');
  await dawn(db, game.gameId);
  await openNight(db, game.gameId);
  const imp = game.seatOf('imp');
  const original = await openPrompt(db, imp);
  await choose(game, 'snakecharmer', 'spy');
  expect(await openPrompt(db, imp)).toEqual(original);
  expect(await openPrompt(db, imp)).toMatchObject({ title: 'Choose a player to kill', header: null });
  await checkRoles(game, false);
});

it('sends the Lunatic’s choice only to the new Demon and uses the real Imp’s attack', async () => {
  const game = await custom([...cast, 'lunatic'], 'imp');
  const snake = game.seatOf('snakecharmer');
  await choose(game, 'snakecharmer', 'chef');
  await dawn(db, game.gameId);
  await openNight(db, game.gameId);
  await choose(game, 'snakecharmer', 'imp');
  expect(await openPrompt(db, snake)).toBeNull();
  await choose(game, 'lunatic', 'chef');
  expect((await openPrompt(db, snake))?.header).toBe('The Lunatic chose ' + game.seatOf('chef').displayName);
  expect(await openPrompt(db, game.seatOf('imp'))).toBeNull();
  await choose(game, 'snakecharmer', 'monk');
  const view = await nightView(db, game.gameId);
  const killers = view.rows.filter((r): r is NightRowCharacter => r.kind === 'character' && !!r.kill);
  expect(killers.map(r => r.seatId)).toEqual([snake.id]);
  await confirmKill(db, game.gameId, { outcome: 'kill_succeeded', diedSeatId: game.seatOf('monk').id, newImpSeatId: null });
});

it('keeps both Barista choices and the new Imp’s separate attack when the second pick hits', async () => {
  const game = await custom();
  const charmer = game.seatOf('snakecharmer');
  const barista = await addTraveller(db, game.gameId, { playerName: 'Barista', travellerType: 'barista', alignment: 'good' });
  await choose(game, 'snakecharmer', 'chef');
  await dawn(db, game.gameId);
  await openNight(db, game.gameId);
  await applyTravellerAbility(db, game.gameId, { kind: 'barista', seatId: barista.seatId, targetSeatId: charmer.id, mode: 'repeat' });
  await choose(game, 'snakecharmer', 'chef');
  expect((await openPrompt(db, game.seatOf('imp')))?.title).toBe('Choose a player to kill');
  await choose(game, 'snakecharmer', 'imp');
  await checkRoles(game, true);
  expect((await openPrompt(db, charmer))?.title).toBe('Choose a player to kill');
  await choose(game, 'snakecharmer', 'monk');
  const night = await nightView(db, game.gameId);
  const turns = night.rows.filter((r): r is NightRowCharacter => r.kind === 'character' && r.seatId === charmer.id);
  expect(turns.map(r => [r.actingAs, r.submission?.targetSeatIds[0]])).toEqual([
    ['snakecharmer', game.seatOf('chef').id],
    ['snakecharmer', game.seatOf('imp').id],
    ['imp', game.seatOf('monk').id],
  ]);
  expect(turns[2].kill?.suggestion?.diedSeatId).toBe(game.seatOf('monk').id);
  await confirmKill(db, game.gameId, { outcome: 'kill_succeeded', diedSeatId: game.seatOf('monk').id, newImpSeatId: null });
  await dawn(db, game.gameId);
  await endGame(db, game.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
  const csv = (await exportGroup(db, game.groupId))['night_actions.csv'];
  const [header, ...rows] = csv.trimEnd().split(/\r?\n/).map(line => line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)); // commas inside quotes belong to the value
  const actions = rows.map(row => Object.fromEntries(header.map((column, i) => [column, row[i]])));
  expect(actions.filter(a => a.phase === 'N2')).toEqual(expect.arrayContaining([
    expect.objectContaining({ character_id_used: 'snakecharmer', ability_repeat: 'false', after_swap: 'false' }),
    expect.objectContaining({ character_id_used: 'snakecharmer', ability_repeat: 'true', after_swap: 'false' }),
    expect.objectContaining({ character_id_used: 'imp', ability_repeat: 'false', after_swap: 'true', outcome: 'kill_succeeded' }),
  ]));
});

it.each(['snakecharmer', 'spy', 'monk'])('does nothing when the Snake Charmer picks %s', async role => {
  const game = await custom();
  await choose(game, 'snakecharmer', role);
  await checkRoles(game, false);
  expect(await revealNext(db, game.seatOf('snakecharmer'))).toBeNull();
  expect(await revealNext(db, game.seatOf(role))).toBeNull();
});

it('does not swap a poisoned Snake Charmer or tell either player why', async () => {
  const game = await custom();
  await setPoisonOverride(db, game.gameId, game.seatOf('snakecharmer').id, true);
  await choose(game, 'snakecharmer', 'imp');
  await checkRoles(game, false);
  expect(await revealNext(db, game.seatOf('snakecharmer'))).toBeNull();
  expect(await revealNext(db, game.seatOf('imp'))).toBeNull();
});

it('trades the players’ actual alignments when they have already changed sides', async () => {
  const game = await custom();
  const snake = game.seatOf('snakecharmer');
  const imp = game.seatOf('imp');
  await dawn(db, game.gameId);
  await saveRuling(db, game.gameId, { kind: 'roles', changes: [
    { seatId: snake.id, characterId: 'snakecharmer', alignment: 'evil' },
    { seatId: imp.id, characterId: 'imp', alignment: 'good' },
  ] });
  await openNight(db, game.gameId);
  await choose(game, 'snakecharmer', 'imp');
  const view = await stView(db, game.gameId);
  expect(view.seats.find(s => s.id === snake.id)).toMatchObject({ currentCharacterId: 'imp', alignment: 'good' });
  expect(view.seats.find(s => s.id === imp.id)).toMatchObject({ currentCharacterId: 'snakecharmer', alignment: 'evil' });
});

it('applies the Goon’s response to a pick without trying to trade roles', async () => {
  const game = await custom([...cast, 'goon']);
  const goon = game.seatOf('goon');
  await db.query("update seats set current_alignment = 'evil' where id = $1", [goon.id]);
  await choose(game, 'snakecharmer', 'goon');
  await checkRoles(game, false);
  const view = await stView(db, game.gameId);
  expect(view.seats.find(s => s.id === goon.id)).toMatchObject({ currentCharacterId: 'goon', alignment: 'good' });
  await dawn(db, game.gameId);
  expect((await stView(db, game.gameId)).day?.impairedSeatIds).toContain(game.seatOf('snakecharmer').id);
});

it.each(['snakecharmer', 'chef'])('resolves the Poisoner first even if the Snake Charmer submits first (%s)', async target => {
  const game = await custom(cast.map(role => role === 'spy' ? 'poisoner' : role));
  await choose(game, 'snakecharmer', 'imp');
  expect(await revealNext(db, game.seatOf('snakecharmer'))).toBeNull();
  await choose(game, 'poisoner', target);
  await checkRoles(game, target !== 'snakecharmer');
});

it('waits for a prior Sailor decision, then applies a healthy pick once', async () => {
  const game = await custom(cast.map(role => role === 'monk' ? 'sailor' : role));
  await choose(game, 'snakecharmer', 'imp');
  await choose(game, 'sailor', 'chef');
  await checkRoles(game, false);
  const night = await nightView(db, game.gameId);
  expect(night.canDawn).toBe(false);
  await expect(dawn(db, game.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  const sailor = night.rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === 'sailor')!;
  await confirmStep(db, game.gameId, { seatId: sailor.seatId, result: sailor.step!.prefill });
  await checkRoles(game, true);
});

it('does not swap the Drunk who thinks they are the Snake Charmer', async () => {
  const game = await custom(['drunk', 'butler', 'chef', 'artist', 'empath', 'baron', 'imp'], 'snakecharmer');
  await choose(game, 'drunk', 'imp');
  expect(await revealNext(db, game.seatOf('drunk'))).toBeNull();
  expect(await revealNext(db, game.seatOf('imp'))).toBeNull();
  expect((await stView(db, game.gameId)).seats.find(s => s.id === game.seatOf('imp').id)?.currentCharacterId).toBe('imp');
});

it('uses the chosen Demon’s actual character on Sects & Violets', async () => {
  const game = await startedGame(db, ['snakecharmer', 'clockmaker', 'dreamer', 'savant', 'artist', 'witch', 'vortox'],
    { scriptId: 'sects-and-violets', playMode: 'online' });
  await openNight(db, game.gameId);
  await choose(game, 'snakecharmer', 'vortox');
  expect(await revealNext(db, game.seatOf('snakecharmer'))).toMatchObject({ kind: 'role_reminder', characterName: 'Vortox' });
  expect(await revealNext(db, game.seatOf('vortox'))).toMatchObject({ kind: 'role_reminder', characterName: 'Snake Charmer' });
});
