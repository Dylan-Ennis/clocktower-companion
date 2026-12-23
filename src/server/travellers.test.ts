import { addNomination, dayView, markDeath, setVotes } from '@/server/day';
import type { Db } from '@/server/db';
import { winSuggestion } from '@/server/endGame';
import { joinGame, seatFromToken } from '@/server/games';
import { dawn, loadSnapshot, openNight } from '@/server/night';
import { sendTeamInfo } from '@/server/nightInfo';
import { startedGame } from '@/server/nightTestKit';
import { openPrompt } from '@/server/nightPhone';
import { revealNext } from '@/server/phone';
import { startVote, voteNow } from '@/server/phoneVote';
import { stView } from '@/server/stView';
import { tableView } from '@/server/table';
import { createTestDb } from '@/server/testDb';
import { addTraveller, removeTraveller } from '@/server/travellers';
import { travellerType } from '@/lib/characters/travellers';

const brewing = ['chef', 'empath', 'monk', 'poisoner', 'imp'];
const guest = { playerName: 'Nora', roleName: 'Wayfarer', ability: 'Ask the Storyteller how to use your mark.', alignment: 'good' } as const;
let db: Db;
beforeEach(async () => { db = await createTestDb(); });

it.each([
  ['trouble-brewing', brewing],
  ['bad-moon-rising', ['sailor', 'innkeeper', 'fool', 'devilsadvocate', 'pukka']],
  ['sects-and-violets', ['mathematician', 'clockmaker', 'dreamer', 'witch', 'vortox']],
] as const)('lets a late Traveller join %s with the current room code and a private alignment', async (scriptId, characters) => {
  const game = await startedGame(db, [...characters], { scriptId });
  const added = await addTraveller(db, game.gameId, { ...guest, alignment: 'evil' });
  const phone = await joinGame(db, { roomCode: game.roomCode, player: { playerId: added.playerId } });
  const seat = await seatFromToken(db, game.gameId, phone.seatToken);
  expect(seat?.seatNumber).toBe(6);
  expect(await revealNext(db, seat!)).toEqual({
    kind: 'role', characterName: guest.roleName, team: 'traveller', abilityText: guest.ability,
    teamInfo: 'You are Evil. The Demon is P5.',
  });
  const publicSeat = (await tableView(db, game.gameId)).seats.at(-1);
  expect(publicSeat).toEqual({
    seatNumber: 6, name: guest.playerName, dead: false, ghostVoteUsed: false,
    travellerRole: guest.roleName, travellerAbility: guest.ability,
  });
  expect(await stView(db, game.gameId)).toMatchObject({
    game: { scriptId, playerCount: 5, travellerCount: 1 },
    seats: expect.arrayContaining([expect.objectContaining({ id: added.seatId, alignment: 'evil', travellerRole: guest.roleName })]),
  });
});

it('includes an active Traveller in regular votes and removes them without erasing their votes or nomination', async () => {
  const game = await startedGame(db, brewing);
  await openNight(db, game.gameId);
  await dawn(db, game.gameId);
  const added = await addTraveller(db, game.gameId, guest);
  const joined = await joinGame(db, { roomCode: game.roomCode, player: { playerId: added.playerId } });
  const chef = game.seatOf('chef');
  await expect(addNomination(db, game.gameId, chef.id, added.seatId)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await expect(removeTraveller(db, game.gameId, chef.id)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  const { nominationId } = await addNomination(db, game.gameId, added.seatId, chef.id);
  await setVotes(db, game.gameId, nominationId, { yesSeatIds: [added.seatId, chef.id] });
  expect((await dayView(db, game.gameId))?.aliveCount).toBe(6);
  await removeTraveller(db, game.gameId, added.seatId);
  await removeTraveller(db, game.gameId, added.seatId);
  expect(await seatFromToken(db, game.gameId, joined.seatToken)).toBeNull();
  await expect(joinGame(db, { roomCode: game.roomCode, player: { playerId: added.playerId } })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  expect((await tableView(db, game.gameId)).seats).toHaveLength(5);
  expect(await dayView(db, game.gameId)).toMatchObject({
    aliveCount: 5, nominations: [{ id: nominationId, nominatorSeatId: added.seatId, voteCount: 2 }],
  });
  expect(await stView(db, game.gameId)).toMatchObject({
    game: { travellerCount: 0 }, departedSeats: [{ id: added.seatId, displayName: guest.playerName }],
  });
});

it('lets a Traveller who arrives after dusk be selected that night and drops them from live choices when they leave', async () => {
  const game = await startedGame(db, brewing);
  await openNight(db, game.gameId);
  const added = await addTraveller(db, game.gameId, guest);
  const poisoner = game.seatOf('poisoner');
  expect((await loadSnapshot(db, game.gameId, 'N1')).some(seat => seat.seatId === added.seatId)).toBe(true);
  expect(await openPrompt(db, poisoner)).toMatchObject({
    players: expect.arrayContaining([expect.objectContaining({ seatId: added.seatId })]),
  });
  await markDeath(db, game.gameId, added.seatId);
  await removeTraveller(db, game.gameId, added.seatId);
  expect((await loadSnapshot(db, game.gameId, 'N1')).some(seat => seat.seatId === added.seatId)).toBe(false);
  await dawn(db, game.gameId);
  expect((await stView(db, game.gameId)).game.currentPhase).toBe('D1');
});

it('ignores a living Traveller when checking the final two', async () => {
  const game = await startedGame(db, brewing);
  await openNight(db, game.gameId);
  await dawn(db, game.gameId);
  await addTraveller(db, game.gameId, guest);
  for (const character of ['chef', 'empath', 'monk']) {
    await markDeath(db, game.gameId, game.seatOf(character).id);
  }
  expect(await winSuggestion(db, game.gameId)).toMatchObject({ win: { team: 'evil', reason: 'final_two' } });
});

it('skips a Traveller who leaves during a phone vote without waiting for their turn to expire', async () => {
  const game = await startedGame(db, brewing, { playMode: 'online' });
  await openNight(db, game.gameId);
  await dawn(db, game.gameId);
  const traveller = await addTraveller(db, game.gameId, guest);
  const chef = game.seatOf('chef');
  const { nominationId } = await addNomination(db, game.gameId, chef.id, game.seatOf('imp').id);
  const start = new Date('2026-12-22T20:00:00Z');
  const after = (ms: number) => new Date(start.getTime() + ms);
  await startVote(db, game.gameId, nominationId, { now: start });
  expect(await voteNow(db, game.gameId, 'D1', after(100))).toMatchObject({ clock: { currentSeatId: traveller.seatId } });
  await removeTraveller(db, game.gameId, traveller.seatId);
  await db.query('update seats set traveller_departed_at = $2 where id = $1', [traveller.seatId, after(200)]);
  expect(await voteNow(db, game.gameId, 'D1', after(300))).toMatchObject({
    clock: { currentSeatId: chef.id, settled: [{ seatId: traveller.seatId, yes: false }] },
  });
});

it('keeps first-night team information governed by the original game size', async () => {
  const game = await startedGame(db, brewing);
  await addTraveller(db, game.gameId, guest);
  await addTraveller(db, game.gameId, { ...guest, playerName: 'Tess' });
  await openNight(db, game.gameId);
  expect(await loadSnapshot(db, game.gameId, 'N1')).toHaveLength(7);
  await expect(sendTeamInfo(db, game.gameId, 'demon_info')).rejects.toMatchObject({ code: 'INVALID_STATE' });
});

describe('official Travellers', () => {
  const saved = async (seatId: string) => (await db.query<{ traveller_type: string | null; traveller_role: string; traveller_ability: string | null }>(
    'select traveller_type, traveller_role, traveller_ability from seats where id = $1', [seatId])).rows[0];

  it('takes the name and ability from the list, not from what was typed', async () => {
    const game = await startedGame(db, brewing);
    const added = await addTraveller(db, game.gameId, { ...guest, travellerType: 'bureaucrat' });
    expect(await saved(added.seatId)).toEqual({
      traveller_type: 'bureaucrat', traveller_role: 'Bureaucrat', traveller_ability: travellerType('bureaucrat')!.ability,
    });
  });

  it('refuses one already seated and one it does not know', async () => {
    const game = await startedGame(db, brewing);
    const first = await addTraveller(db, game.gameId, { ...guest, travellerType: 'thief' });
    const again = { ...guest, playerName: 'Tess', travellerType: 'thief' };
    await expect(addTraveller(db, game.gameId, again)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(addTraveller(db, game.gameId, { ...again, travellerType: 'nobody' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await removeTraveller(db, game.gameId, first.seatId);
    await expect(addTraveller(db, game.gameId, again)).resolves.toMatchObject({ seatId: expect.any(String) });
  });

  it('keeps a Custom Traveller as typed', async () => {
    const game = await startedGame(db, brewing);
    const added = await addTraveller(db, game.gameId, guest);
    expect(await saved(added.seatId)).toEqual({ traveller_type: null, traveller_role: guest.roleName, traveller_ability: guest.ability });
  });
});
