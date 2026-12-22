import type { Db } from '@/server/db';
import { addNomination, dayView, setVotes } from '@/server/day';
import { addLobbyPlayer, createGame, joinGame, listSeats, moveLobbySeat, resizeLobby, seatFromToken } from '@/server/games';
import { createGroup } from '@/server/groups';
import { dawn, loadSnapshot, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { startedGame } from '@/server/nightTestKit';
import { castVote, startVote, voteNow } from '@/server/phoneVote';
import { removePlayingSeat, restorePlayingSeat } from '@/server/playingSeats';
import { saveSetupDraft } from '@/server/setup';
import { stView } from '@/server/stView';
import { tableView } from '@/server/table';
import { createTestDb } from '@/server/testDb';

const characters = ['chef', 'empath', 'monk', 'poisoner', 'imp'];
let db: Db;
beforeEach(async () => { db = await createTestDb(); });

async function lobby() {
  const { groupId } = await createGroup(db, 'Player roster');
  return createGame(db, {
    groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: false,
  });
}

it('lets the Storyteller reserve an existing lobby slot by name so the player can join with the same code', async () => {
  const game = await lobby();
  const draft = { scriptId: 'trouble-brewing', characterIds: characters, drunkShownCharacterId: null, bluffs: [], redHerringSeatNumber: null };
  await saveSetupDraft(db, game.gameId, draft);
  const added = await addLobbyPlayer(db, game.gameId, ' Rowan ');
  expect(await stView(db, game.gameId)).toMatchObject({
    game: { roomCode: game.roomCode, playerCount: 5 },
    setupDraft: draft,
    seats: [{ id: added.seatId, displayName: 'Rowan', seatNumber: 1, released: true }],
  });
  await expect(addLobbyPlayer(db, game.gameId, 'Rowan')).rejects.toMatchObject({ code: 'ALREADY_SEATED' });
  await expect(addLobbyPlayer(db, game.gameId, 'Storyteller')).rejects.toMatchObject({ code: 'ALREADY_SEATED' });
  const joined = await joinGame(db, { roomCode: game.roomCode, player: { playerId: added.playerId } });
  expect(joined.seatId).toBe(added.seatId);
  expect(await seatFromToken(db, game.gameId, joined.seatToken)).toMatchObject({ displayName: 'Rowan', releasedAt: null });
});

it('changes lobby capacity while preserving the room, occupied seats, and retained role assignments', async () => {
  const game = await lobby();
  const draft = { scriptId: 'trouble-brewing', characterIds: characters, drunkShownCharacterId: null, bluffs: [], redHerringSeatNumber: 5 };
  await saveSetupDraft(db, game.gameId, draft);
  const added = await addLobbyPlayer(db, game.gameId, 'Rowan');
  await resizeLobby(db, game.gameId, 6);
  expect(await stView(db, game.gameId)).toMatchObject({
    game: { roomCode: game.roomCode, playerCount: 6 },
    setupDraft: { ...draft, characterIds: [...characters, ''] },
  });
  await moveLobbySeat(db, game.gameId, added.seatId, 6);
  await expect(resizeLobby(db, game.gameId, 4)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await moveLobbySeat(db, game.gameId, added.seatId, 4);
  await resizeLobby(db, game.gameId, 4);
  expect(await stView(db, game.gameId)).toMatchObject({
    game: { roomCode: game.roomCode, playerCount: 4, isPractice: true },
    setupDraft: { ...draft, characterIds: characters.slice(0, 4), redHerringSeatNumber: null },
    seats: [{ id: added.seatId, seatNumber: 4 }],
  });
});

it('removes a regular player from live play and the execution block without erasing the vote', async () => {
  const game = await startedGame(db, characters);
  await openNight(db, game.gameId);
  await dawn(db, game.gameId);
  const chef = game.seatOf('chef');
  const monk = game.seatOf('monk');
  const { nominationId } = await addNomination(db, game.gameId, chef.id, monk.id);
  await setVotes(db, game.gameId, nominationId, { yesSeatIds: [chef.id, monk.id, game.seatOf('empath').id] });
  expect(await dayView(db, game.gameId)).toMatchObject({ nominations: [{ onTheBlock: true }] });

  await removePlayingSeat(db, game.gameId, monk.id);
  await removePlayingSeat(db, game.gameId, monk.id);
  expect(await seatFromToken(db, game.gameId, game.seatTokens.get(monk.id))).toBeNull();
  await expect(joinGame(db, { roomCode: game.roomCode, player: { playerId: monk.playerId } })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  expect((await tableView(db, game.gameId)).seats.map(seat => seat.seatNumber)).toEqual([1, 2, 4, 5]);
  expect(await dayView(db, game.gameId)).toMatchObject({
    aliveCount: 4,
    nominations: [{ id: nominationId, voteCount: 3, onTheBlock: false, executed: false }],
  });
  expect(await stView(db, game.gameId)).toMatchObject({ departedSeats: [{ id: monk.id, displayName: monk.displayName }] });
  expect((await db.query('select * from deaths where game_id = $1', [game.gameId])).rows).toEqual([]);

  await restorePlayingSeat(db, game.gameId, monk.id);
  await restorePlayingSeat(db, game.gameId, monk.id);
  const rejoined = await joinGame(db, { roomCode: game.roomCode, player: { playerId: monk.playerId } });
  expect(rejoined.seatId).toBe(monk.id);
  expect(await seatFromToken(db, game.gameId, rejoined.seatToken)).toMatchObject({ currentCharacterId: 'monk', seatNumber: 3 });
  expect(await seatFromToken(db, game.gameId, game.seatTokens.get(monk.id))).toBeNull();
});

it('keeps a skipped phone-vote turn settled when a removed player returns during the same vote', async () => {
  const game = await startedGame(db, characters, { playMode: 'online' });
  await openNight(db, game.gameId);
  await dawn(db, game.gameId);
  const chef = game.seatOf('chef');
  const empath = game.seatOf('empath');
  const { nominationId } = await addNomination(db, game.gameId, chef.id, game.seatOf('imp').id);
  const start = new Date('2026-12-22T20:00:00Z');
  const at = (ms: number) => new Date(start.getTime() + ms);
  await startVote(db, game.gameId, nominationId, { now: start });
  expect(await voteNow(db, game.gameId, 'D1', at(100))).toMatchObject({ clock: { currentSeatId: chef.id } });
  await removePlayingSeat(db, game.gameId, chef.id);
  await db.query('update seats set traveller_departed_at = $2 where id = $1', [chef.id, at(200)]);
  await restorePlayingSeat(db, game.gameId, chef.id);
  expect(await voteNow(db, game.gameId, 'D1', at(300))).toMatchObject({
    clock: { currentSeatId: empath.id, settled: [{ seatId: chef.id, yes: false }] },
  });
  await castVote(db, empath, nominationId, true, { now: at(400) });
  expect(await voteNow(db, game.gameId, 'D1', at(500))).toMatchObject({
    clock: { currentSeatId: game.seatOf('monk').id, settled: [{ seatId: chef.id, yes: false }, { seatId: empath.id, yes: true }] },
  });
});

it('restores the normal night prompt when a regular player returns after missing dusk', async () => {
  const game = await startedGame(db, characters);
  const poisoner = game.seatOf('poisoner');
  await removePlayingSeat(db, game.gameId, poisoner.id);
  await openNight(db, game.gameId);
  expect((await loadSnapshot(db, game.gameId, 'N1')).map(seat => seat.seatId)).not.toContain(poisoner.id);
  await restorePlayingSeat(db, game.gameId, poisoner.id);
  const joined = await joinGame(db, { roomCode: game.roomCode, player: { playerId: poisoner.playerId } });
  const seat = await seatFromToken(db, game.gameId, joined.seatToken);
  const prompt = await openPrompt(db, seat!);
  expect(prompt).toMatchObject({ count: 1, players: expect.any(Array) });
  await removePlayingSeat(db, game.gameId, poisoner.id);
  await restorePlayingSeat(db, game.gameId, poisoner.id);
  const returned = await joinGame(db, { roomCode: game.roomCode, player: { playerId: poisoner.playerId } });
  expect(await openPrompt(db, (await seatFromToken(db, game.gameId, returned.seatToken))!)).toMatchObject({ promptId: prompt!.promptId });
  expect((await listSeats(db, game.gameId)).map(seat => seat.seatNumber)).toEqual([1, 2, 3, 4, 5]);
});

it('keeps a submitted night choice in history and reaches dawn after its target leaves', async () => {
  const game = await startedGame(db, characters);
  await openNight(db, game.gameId);
  const poisoner = game.seatOf('poisoner');
  const target = game.seatOf('chef');
  const prompt = await openPrompt(db, poisoner);
  await submitPrompt(db, poisoner, { promptId: prompt!.promptId, targetSeatIds: [target.id] });
  await removePlayingSeat(db, game.gameId, target.id);
  await dawn(db, game.gameId);
  expect(await stView(db, game.gameId)).toMatchObject({ game: { currentPhase: 'D1' } });
  expect((await db.query('select target_1_id from night_actions where game_id = $1 and player_id = $2',
    [game.gameId, poisoner.playerId])).rows).toEqual([{ target_1_id: target.playerId }]);
});

it('releases the Demon’s prompt when the regular player it was waiting for leaves', async () => {
  const game = await startedGame(db, ['sailor', 'innkeeper', 'fool', 'gossip', 'pacifist', 'goon', 'lunatic', 'mastermind', 'po'], {
    scriptId: 'bad-moon-rising', drunkShown: 'shabaloth',
  });
  await openNight(db, game.gameId);
  await dawn(db, game.gameId);
  await openNight(db, game.gameId);
  const demon = game.seatOf('po');
  expect(await openPrompt(db, demon)).toBeNull();
  await removePlayingSeat(db, game.gameId, game.seatOf('lunatic').id);
  expect(await openPrompt(db, demon)).not.toBeNull();
  await dawn(db, game.gameId);
  expect(await stView(db, game.gameId)).toMatchObject({ game: { currentPhase: 'D2' } });
});
