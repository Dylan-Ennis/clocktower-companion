import type { Db } from '@/server/db';
import { addNomination, dayView, markDeath, setLoggingLevel, setVotes } from '@/server/day';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { phoneView } from '@/server/phone';
import { castVote, setVoteHand, startVote } from '@/server/phoneVote';
import { createTestDb } from '@/server/testDb';

let db: Db;
let game: StartedGame;
const roles = ['washerwoman', 'empath', 'virgin', 'chef', 'monk', 'butler', 'poisoner', 'imp'];
const id = (role: string) => game.seatOf(role).id;
const day = async () => (await dayView(db, game.gameId))!;

beforeEach(async () => { db = await createTestDb(); });

async function play(playMode: 'in_person' | 'online', poisoned = false) {
  game = await startedGame(db, roles, { playMode });
  await openNight(db, game.gameId);
  for (const [actor, target] of [['poisoner', poisoned ? 'butler' : 'monk'], ['butler', 'poisoner']]) {
    const seat = game.seatOf(actor);
    const prompt = (await openPrompt(db, seat))!;
    await submitPrompt(db, seat, { promptId: prompt.promptId, targetSeatIds: [id(target)] });
  }
  await dawn(db, game.gameId);
}

async function nominate(by: string, target: string) {
  return (await addNomination(db, game.gameId, id(by), id(target))).nominationId;
}

it('shows the Storyteller the Butler’s choice and records the hands actually raised', async () => {
  await play('in_person');
  await setLoggingLevel(db, game.gameId, 'full');
  expect((await day()).masterVotes).toEqual([{ seatId: id('butler'), masterSeatId: id('poisoner') }]);
  const nominationId = await nominate('empath', 'imp');
  const voters = ['washerwoman', 'empath', 'chef', 'butler'];
  await setVotes(db, game.gameId, nominationId, { yesSeatIds: voters.map(id) });
  expect((await day()).nominations[0]).toMatchObject({ voteCount: 4, onTheBlock: true, yesSeatIds: voters.map(id) });
  await setVotes(db, game.gameId, nominationId, { yesSeatIds: [...voters, 'poisoner'].map(id) });
  expect((await day()).nominations[0]).toMatchObject({ voteCount: 5, onTheBlock: true });
});

it('shows the master’s raised or lowered hand to the whole table and their identity only to the Butler', async () => {
  await play('online');
  const nominationId = await nominate('chef', 'imp');
  await startVote(db, game.gameId, nominationId);
  const master = game.seatOf('poisoner');
  const butler = game.seatOf('butler');
  await setVoteHand(db, master, nominationId, true);
  const voter = await phoneView(db, butler);
  expect(voter).toMatchObject({ masterSeatNumber: master.seatNumber });
  expect(voter).not.toHaveProperty('table.online.vote.masterSeatNumber');
  const other = await phoneView(db, game.seatOf('chef'));
  expect(other).not.toHaveProperty('masterSeatNumber');
  expect(other).toMatchObject({ table: { online: { vote: { nominationId, raisedSeatNumbers: [master.seatNumber], settled: [] } } } });
  expect((await day()).nominations[0]).toMatchObject({ raisedSeatIds: [master.id], yesSeatIds: [], voteCount: 0 });

  await setVoteHand(db, master, nominationId, false);
  expect(await phoneView(db, butler)).toMatchObject({ table: { online: { vote: { raisedSeatNumbers: [] } } } });
  await setVoteHand(db, master, nominationId, true);
  for (const role of roles.slice(0, roles.indexOf('butler'))) {
    await castVote(db, game.seatOf(role), nominationId, false);
  }
  expect(await phoneView(db, butler)).toMatchObject({
    masterSeatNumber: master.seatNumber,
    table: { online: { vote: { currentSeatNumber: butler.seatNumber, raisedSeatNumbers: [master.seatNumber] } } },
  });
  await castVote(db, butler, nominationId, true);
  await castVote(db, master, nominationId, false);
  await castVote(db, game.seatOf('imp'), nominationId, false);
  expect((await day()).nominations[0]).toMatchObject({ voteCount: 1, yesSeatIds: [butler.id], phoneVote: 'closed' });
});

it('reminds the Butler privately on their turn and keeps a mistaken vote in the public total', async () => {
  await play('online');
  const nominationId = await nominate('chef', 'imp');
  await startVote(db, game.gameId, nominationId);
  const yes = ['washerwoman', 'empath', 'chef', 'butler'];
  for (const role of roles) {
    if (role === 'butler') {
      const voter = await phoneView(db, game.seatOf(role));
      expect(voter).toMatchObject({ masterSeatNumber: game.seatOf('poisoner').seatNumber });
      expect(voter).not.toHaveProperty('table.online.vote.masterSeatNumber');
      expect(await phoneView(db, game.seatOf('chef'))).not.toHaveProperty('masterSeatNumber');
    }
    await castVote(db, game.seatOf(role), nominationId, yes.includes(role));
  }
  expect((await day()).nominations[0]).toMatchObject({
    voteCount: 4, onTheBlock: true, phoneVote: 'closed', yesSeatIds: yes.map(id),
  });
});

it('keeps the private reminder for a poisoned Butler without revealing the poison', async () => {
  await play('online', true);
  expect((await day()).masterVotes).toBeUndefined();
  const nominationId = await nominate('chef', 'monk');
  await startVote(db, game.gameId, nominationId);
  expect(await phoneView(db, game.seatOf('butler'))).toMatchObject({ masterSeatNumber: game.seatOf('poisoner').seatNumber });
});

it('lets a dead Butler spend their ghost vote freely', async () => {
  await play('online');
  await markDeath(db, game.gameId, id('butler'));
  expect((await day()).masterVotes).toBeUndefined();
  const nominationId = await nominate('chef', 'monk');
  await startVote(db, game.gameId, nominationId);
  expect(await phoneView(db, game.seatOf('butler'))).not.toHaveProperty('masterSeatNumber');
  await castVote(db, game.seatOf('butler'), nominationId, true);
  expect(await phoneView(db, game.seatOf('butler'))).toMatchObject({ life: { ghostVoteUsed: true } });
});

it('allows an in-person vote by a poisoned Butler or a dead Butler with a ghost vote', async () => {
  await play('in_person', true);
  const first = await nominate('chef', 'imp');
  await setVotes(db, game.gameId, first, { yesSeatIds: [id('butler')] });
  expect((await day()).nominations[0].voteCount).toBe(1);
  await play('in_person');
  await markDeath(db, game.gameId, id('butler'));
  const second = await nominate('chef', 'imp');
  await setVotes(db, game.gameId, second, { yesSeatIds: [id('butler')] });
  expect((await day()).nominations[0].voteCount).toBe(1);
});
