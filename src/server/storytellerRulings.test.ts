import { GET as getThread, POST as sendReply } from '@/app/api/games/[gameId]/storyteller/route';
import { GET as getStThread, POST as sendPrivate } from '@/app/api/games/[gameId]/st/storyteller/route';
import type { Db } from '@/server/db';
import { executedPlayerOn } from '@/server/day';
import { endGame } from '@/server/endGame';
import { exportGroup } from '@/server/export';
import { cookieNames } from '@/server/http';
import { dawn, openNight as dusk } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { createTestDb } from '@/server/testDb';
import { saveRuling, storytellerNotes } from '@/server/storytellerRulings';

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
    const { rows: open } = await db.query(
      'select 1 from night_prompts where game_id = $1 and seat_id = $2 and closed_at is null', [game.gameId, snake.id]);
    expect(open).toHaveLength(0);
    const other = await getThread(request(seatCookie(game.seatOf('witch'))), ctx());
    expect(await other.json()).toMatchObject({ messages: [] });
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
