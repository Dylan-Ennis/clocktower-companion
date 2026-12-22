import { GET as getThread, POST as sendReply } from '@/app/api/games/[gameId]/storyteller/route';
import { GET as getStThread, POST as sendPrivate } from '@/app/api/games/[gameId]/st/storyteller/route';
import { POST as postRuling } from '@/app/api/games/[gameId]/st/rulings/route';
import { getCharacter } from '@/lib/characters';
import type { Db } from '@/server/db';
import { executedPlayerOn } from '@/server/day';
import { endGame } from '@/server/endGame';
import { exportGroup } from '@/server/export';
import { cookieNames } from '@/server/http';
import { dawn, openNight as dusk } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { createTestDb } from '@/server/testDb';
import { saveRuling, storytellerNotes } from '@/server/storytellerRulings';
import { addTraveller, removeTraveller } from '@/server/travellers';

const scriptId = 'sects-and-violets';
const cast = ['clockmaker', 'dreamer', 'snakecharmer', 'artist', 'savant', 'witch', 'vortox'];
type Game = Awaited<ReturnType<typeof startedGame>>;

let db: Db;
let game: Game;
beforeEach(async () => {
  db = await createTestDb();
  (globalThis as { __ccDb?: Promise<Db> }).__ccDb = Promise.resolve(db);
  game = await startedGame(db, cast, { scriptId, playMode: 'online' });
});
afterEach(() => { delete (globalThis as { __ccDb?: Promise<Db> }).__ccDb; });

const ctx = () => ({ params: Promise.resolve({ gameId: game.gameId }) });
const stCookie = () => cookieNames.st(game.gameId) + '=' + game.stCode;
const seatCookie = (seat: StartedGame['seats'][number]) =>
  cookieNames.seat(game.gameId) + '=' + game.seatTokens.get(seat.id);
const request = (cookie: string, body?: object, query = '') => new Request('http://test/storyteller' + query, {
  method: body ? 'POST' : 'GET',
  headers: { cookie, 'content-type': 'application/json' },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

describe('in-app Storyteller rulings', () => {
  it('keeps Travellers out of Dreamer targets even if they join after dusk', async () => {
    const before = await addTraveller(db, game.gameId, { playerName: 'Early Traveller', alignment: 'good' });
    await dusk(db, game.gameId);
    const after = await addTraveller(db, game.gameId, { playerName: 'Late Traveller', alignment: 'evil' });
    const dreamer = game.seatOf('dreamer');
    const prompt = (await openPrompt(db, dreamer))!;
    expect(prompt.allowSelf).toBe(false);
    expect(prompt.notSeatIds).toEqual(expect.arrayContaining([before.seatId, after.seatId]));
    for (const id of [dreamer.id, before.seatId, after.seatId]) {
      await expect(submitPrompt(db, dreamer, { promptId: prompt.promptId, targetSeatIds: [id] }))
        .rejects.toMatchObject({ code: 'INVALID_TARGETS' });
    }
    await expect(submitPrompt(db, dreamer, { promptId: prompt.promptId, targetSeatIds: [game.seatOf('vortox').id] }))
      .resolves.toHaveProperty('ring');
  });

  it('gives the Witch a curse choice with four living seats and a decoy with three', async () => {
    await dusk(db, game.gameId);
    await dawn(db, game.gameId);
    for (const character of ['clockmaker', 'dreamer', 'snakecharmer', 'savant']) {
      await saveRuling(db, game.gameId, { kind: 'death', seatId: game.seatOf(character).id, cause: 'other' });
    }
    const traveller = await addTraveller(db, game.gameId, { playerName: 'Traveller', alignment: 'good' });
    const witch = game.seatOf('witch');
    await dusk(db, game.gameId);
    expect(await openPrompt(db, witch)).toMatchObject({ title: getCharacter('witch').promptTitle });
    await dawn(db, game.gameId);
    await removeTraveller(db, game.gameId, traveller.seatId);
    await dusk(db, game.gameId);
    expect(await openPrompt(db, witch)).toMatchObject({ title: 'Pick the player you suspect most' });
    expect((await nightView(db, game.gameId)).rows.some(row => row.kind === 'character' && row.seatId === witch.id)).toBe(false);
  });

  it('records the Pit-Hag’s choice separately from the Storyteller’s private role change', async () => {
    const g = await startedGame(db, cast.map(role => role === 'witch' ? 'pithag' : role), { scriptId });
    const hag = g.seatOf('pithag');
    const target = g.seatOf('artist');
    await dusk(db, g.gameId);
    expect(await openPrompt(db, hag)).toMatchObject({ title: 'Pick the player you suspect most' });
    await dawn(db, g.gameId);
    await revealNext(db, target);
    await dusk(db, g.gameId);
    const prompt = (await openPrompt(db, hag))!;
    expect(prompt).toMatchObject({ count: 1, chooseCharacter: true });
    expect(prompt.characters?.map(c => c.id)).toEqual(expect.arrayContaining(['artist', 'flowergirl']));
    await submitPrompt(db, hag, { promptId: prompt.promptId, targetSeatIds: [target.id], characterId: 'flowergirl' });
    expect(await revealNext(db, target)).toBeNull();
    await saveRuling(db, g.gameId, { kind: 'roles', changes: [{ seatId: target.id, characterId: 'flowergirl', alignment: 'good' }] });
    expect(await revealNext(db, target)).toMatchObject({ kind: 'role_reminder', characterName: 'Flowergirl' });
  });

  it.each(['seamstress', 'philosopher'])('lets the %s pass and only spends an actual choice', async role => {
    const g = await startedGame(db, cast.map(c => c === 'artist' ? role : c), { scriptId });
    const seat = g.seatOf(role);
    const targetSeatIds = role === 'seamstress' ? [g.seatOf('witch').id, g.seatOf('vortox').id] : [];
    const characterId = role === 'philosopher' ? 'savant' : null;
    await dusk(db, g.gameId);
    const first = (await openPrompt(db, seat))!;
    expect(first.optional).toBe(true);
    await submitPrompt(db, seat, { promptId: first.promptId, targetSeatIds: [] });
    await dawn(db, g.gameId);
    await dusk(db, g.gameId);
    const second = (await openPrompt(db, seat))!;
    expect(second.title).toBe(first.title);
    await submitPrompt(db, seat, { promptId: second.promptId, targetSeatIds, characterId });
    await dawn(db, g.gameId);
    await dusk(db, g.gameId);
    expect(await openPrompt(db, seat)).toMatchObject({ title: 'Pick the player you suspect most', optional: false });

    await dawn(db, g.gameId);
    await saveRuling(db, g.gameId, { kind: 'roles', changes: [{ seatId: seat.id, characterId: 'artist', alignment: 'good' }] });
    await saveRuling(db, g.gameId, { kind: 'roles', changes: [{ seatId: seat.id, characterId: role, alignment: 'good' }] });
    await dusk(db, g.gameId);
    expect(await openPrompt(db, seat)).toMatchObject({ title: first.title, optional: true });
  });

  it.each([
    ['fanggu', 'barber'],
    ['nodashii', 'artist'],
    ['vigormortis', 'artist'],
    ['vortox', 'artist'],
  ] as const)('shows %s on the phone and records its ruled Night 2 kill', async (role, extra) => {
    game = await startedGame(db,
      ['clockmaker', 'dreamer', 'snakecharmer', extra, 'savant', 'witch', role],
      { scriptId, revealRoles: false });
    const demon = game.seatOf(role);
    expect(await revealNext(db, demon)).toMatchObject({
      kind: 'role', characterName: getCharacter(role).name, abilityText: getCharacter(role).abilityText,
    });
    await dusk(db, game.gameId);
    expect(await openPrompt(db, demon)).toMatchObject({ title: 'Pick the player you suspect most' });
    await dawn(db, game.gameId);
    await dusk(db, game.gameId);
    const prompt = (await openPrompt(db, demon))!;
    expect(prompt.title).toBe(getCharacter(role).promptTitle);
    const target = game.seatOf('savant');
    await submitPrompt(db, demon, { promptId: prompt.promptId, targetSeatIds: [target.id] });
    const ruling = { phase: 'N2', kind: 'death', seatId: target.id, sourceSeatId: demon.id, cause: 'demon_kill' };
    expect((await postRuling(request(seatCookie(demon), ruling), ctx())).status).toBe(403);
    expect((await postRuling(request(stCookie(), ruling), ctx())).status).toBe(200);
    await dawn(db, game.gameId);
    const deaths = await db.query(
      'select phase, cause, source_character_id from deaths where game_id = $1 and player_id = $2',
      [game.gameId, target.playerId]);
    expect(deaths.rows).toEqual([{ phase: 'N2', cause: 'demon_kill', source_character_id: role }]);
  });

  it('continues the game with the new Fang Gu after a ruled transfer', async () => {
    const g = await startedGame(db, [...cast.slice(0, 3), 'barber', 'savant', 'witch', 'fanggu'], { scriptId });
    const demon = g.seatOf('fanggu');
    const outsider = g.seatOf('barber');
    await dusk(db, g.gameId);
    await dawn(db, g.gameId);
    await revealNext(db, outsider);
    await dusk(db, g.gameId);
    const prompt = (await openPrompt(db, demon))!;
    await submitPrompt(db, demon, { promptId: prompt.promptId, targetSeatIds: [outsider.id] });
    await saveRuling(db, g.gameId, { kind: 'roles', changes: [{ seatId: outsider.id, characterId: 'fanggu', alignment: 'evil' }] });
    await saveRuling(db, g.gameId, { kind: 'death', seatId: demon.id, sourceSeatId: demon.id, cause: 'demon_kill' });
    expect(await revealNext(db, outsider)).toMatchObject({ kind: 'role_reminder', characterName: 'Fang Gu' });
    await dawn(db, g.gameId);
    await dusk(db, g.gameId);
    expect(await openPrompt(db, outsider)).toMatchObject({ title: getCharacter('fanggu').promptTitle });
    expect(await openPrompt(db, demon)).toMatchObject({ title: 'Pick the player you suspect most' });
  });

  it('accepts only good characters for the Philosopher and Cerenovus prompts', async () => {
    const g = await startedGame(db, cast.map(role => role === 'artist' ? 'philosopher' : role === 'witch' ? 'cerenovus' : role), { scriptId });
    await dusk(db, g.gameId);
    for (const role of ['philosopher', 'cerenovus']) {
      const seat = g.seatOf(role);
      const prompt = (await openPrompt(db, seat))!;
      expect(prompt.characters?.some(c => c.id === 'vortox')).toBe(false);
      expect(prompt.characters?.some(c => c.id === 'savant')).toBe(true);
      const pick = { promptId: prompt.promptId, targetSeatIds: role === 'cerenovus' ? [g.seatOf('dreamer').id] : [] };
      await expect(submitPrompt(db, seat, { ...pick, characterId: 'vortox' })).rejects.toMatchObject({ code: 'INVALID_TARGETS' });
      await expect(submitPrompt(db, seat, { ...pick, characterId: 'savant' })).resolves.toHaveProperty('ring');
    }
  });

  it('keeps night messages private and records player replies for completed-game export', async () => {
    // These two messages straddle a decimal boundary in the event sequence.
    await db.query("select setval(pg_get_serial_sequence('events', 'id'), 98)");
    const savant = game.seatOf('savant');
    const other = game.seatOf('artist');
    const text = 'Your two statements for today.';
    expect((await sendPrivate(request(seatCookie(other), { seatId: savant.id, body: text }), ctx())).status).toBe(403);
    expect((await sendPrivate(request(stCookie(), { seatId: savant.id, body: text }), ctx())).status).toBe(201);
    const mine = await getThread(request(seatCookie(savant)), ctx());
    expect(await mine.json()).toMatchObject({ messages: [{ body: text, fromStoryteller: true, phase: 'N1' }] });
    const peek = await getThread(request(seatCookie(other), undefined, '?seatId=' + savant.id), ctx());
    expect(await peek.json()).toEqual({ messages: [] });
    expect((await getStThread(request(seatCookie(other), undefined, '?seatId=' + savant.id), ctx())).status).toBe(403);
    const reply = 'I have a follow-up question.';
    expect((await sendReply(request(seatCookie(savant), { seatId: other.id, body: reply }), ctx())).status).toBe(201);
    const thread = await getStThread(request(stCookie(), undefined, '?seatId=' + savant.id), ctx());
    expect(await thread.json()).toMatchObject({ messages: [{ body: text }, { body: reply, fromStoryteller: false }] });
    expect((await exportGroup(db, game.groupId))['events.csv']).not.toContain(reply);
    await endGame(db, game.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
    expect((await exportGroup(db, game.groupId))['events.csv']).toContain(reply);
  });

  it('records both sides of a swap atomically and informs only the affected seats', async () => {
    const snake = game.seatOf('snakecharmer');
    const demon = game.seatOf('vortox');
    const roles = [
      { seatId: snake.id, characterId: 'vortox', alignment: 'evil' as const },
      { seatId: demon.id, characterId: 'snakecharmer', alignment: 'good' as const },
    ];
    await dusk(db, game.gameId);
    await expect(saveRuling(db, game.gameId, { kind: 'roles', changes: [roles[0], { ...roles[1], characterId: 'imp' }] }))
      .rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await saveRuling(db, game.gameId, { kind: 'roles', changes: roles });
    await saveRuling(db, game.gameId, { kind: 'roles', changes: roles });
    const { rows } = await db.query<{ player_id: string; to_character_id: string; to_alignment: string }>(
      'select player_id, to_character_id, to_alignment from role_changes where game_id = $1', [game.gameId]);
    expect(rows).toEqual(expect.arrayContaining(roles.map((x, i) => ({
      player_id: [snake, demon][i].playerId, to_character_id: x.characterId, to_alignment: x.alignment,
    }))));
    expect(rows).toHaveLength(2);
    const refreshed = await getThread(request(seatCookie(snake)), ctx());
    expect(await refreshed.json()).toMatchObject({ messages: [{ body: 'Your character is now Vortox. Your alignment is evil.' }] });
    expect(await revealNext(db, snake)).toMatchObject({
      kind: 'role_reminder', characterName: 'Vortox', abilityText: getCharacter('vortox').abilityText,
    });
    expect(await revealNext(db, demon)).toMatchObject({
      kind: 'role_reminder', characterName: 'Snake Charmer', abilityText: getCharacter('snakecharmer').abilityText,
    });
    expect(await revealNext(db, snake)).toBeNull();
    expect(await revealNext(db, game.seatOf('witch'))).toBeNull();
    const { rows: open } = await db.query(
      'select 1 from night_prompts where game_id = $1 and seat_id = $2 and closed_at is null', [game.gameId, snake.id]);
    expect(open).toHaveLength(0);
    const other = await getThread(request(seatCookie(game.seatOf('witch'))), ctx());
    expect(await other.json()).toMatchObject({ messages: [] });

    await saveRuling(db, game.gameId, { kind: 'roles', changes: [
      { seatId: snake.id, characterId: 'snakecharmer', alignment: 'good' },
      { seatId: demon.id, characterId: 'vortox', alignment: 'evil' },
    ] });
    expect(await revealNext(db, demon)).toEqual({
      kind: 'role_reminder', characterName: 'Vortox', team: 'demon', abilityText: getCharacter('vortox').abilityText,
    });
  });

  it('tracks a private reminder across phases and lets the Storyteller clear it', async () => {
    const seatId = game.seatOf('artist').id;
    await saveRuling(db, game.gameId, { kind: 'note', seatId, note: 'Asked a question today.' });
    await dusk(db, game.gameId);
    await dawn(db, game.gameId);
    expect(await storytellerNotes(db, game.gameId)).toEqual({ [seatId]: 'Asked a question today.' });
    await saveRuling(db, game.gameId, { kind: 'note', seatId, note: '' });
    expect(await storytellerNotes(db, game.gameId)).toEqual({});
  });

  it('logs and undoes a Storyteller execution even when the player was already dead', async () => {
    const who = game.seatOf('artist');
    await dusk(db, game.gameId);
    await saveRuling(db, game.gameId, { kind: 'death', seatId: who.id, sourceSeatId: game.seatOf('witch').id, cause: 'ability' });
    await dawn(db, game.gameId);
    await saveRuling(db, game.gameId, { kind: 'execution', seatId: who.id, sourceSeatId: game.seatOf('witch').id });
    expect(await executedPlayerOn(db, game.gameId, 'D1')).toBe(who.playerId);
    await expect(saveRuling(db, game.gameId, { kind: 'execution', seatId: game.seatOf('savant').id })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await saveRuling(db, game.gameId, { kind: 'undo_execution', seatId: who.id });
    expect(await executedPlayerOn(db, game.gameId, 'D1')).toBeNull();
    const { rows: [seat] } = await db.query('select is_alive, died_in_phase from seats where id = $1', [who.id]);
    expect(seat).toEqual({ is_alive: false, died_in_phase: 'N1' });
  });
});
