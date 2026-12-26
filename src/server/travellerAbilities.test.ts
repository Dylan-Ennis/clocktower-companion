import { addNomination, daySeats, dayView, execute, markDeath, setVotes } from '@/server/day';
import { openConversation, postMessage } from '@/server/chat';
import type { Db } from '@/server/db';
import { recordExile, undoExile } from '@/server/exile';
import { listSeats } from '@/server/games';
import { dawn, openNight } from '@/server/night';
import { sendInfo } from '@/server/nightInfo';
import { startedGame } from '@/server/nightTestKit';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { revealNext } from '@/server/phone';
import { castVote, startVote, voteNow } from '@/server/phoneVote';
import { createTestDb } from '@/server/testDb';
import { stView } from '@/server/stView';
import { tableView } from '@/server/table';
import { addTraveller } from '@/server/travellers';
import { applyTravellerAbility } from '@/server/travellerAbilities';

const scripts = {
  'trouble-brewing': ['chef', 'empath', 'monk', 'poisoner', 'imp'],
  'bad-moon-rising': ['sailor', 'innkeeper', 'fool', 'devilsadvocate', 'pukka'],
  'sects-and-violets': ['clockmaker', 'dreamer', 'seamstress', 'witch', 'nodashii'],
};
const noSuccessor = { scarletWomanTakesOver: false };

let db: Db;
beforeEach(async () => { db = await createTestDb(); });

async function game(scriptId: keyof typeof scripts, playMode?: 'online' | 'in_person') {
  const g = await startedGame(db, scripts[scriptId], { scriptId, playMode });
  return {
    ...g,
    async add(travellerType: string, alignment: 'good' | 'evil' = 'good') {
      return addTraveller(db, g.gameId, { travellerType, playerName: travellerType, alignment });
    },
    async startDay() {
      await openNight(db, g.gameId);
      await dawn(db, g.gameId);
    },
    act: (input: Parameters<typeof applyTravellerAbility>[2]) => applyTravellerAbility(db, g.gameId, input),
  };
}

it('applies both night vote modifiers to the named ballot and clears them the next day', async () => {
  const g = await game('trouble-brewing');
  const bureaucrat = await g.add('bureaucrat');
  const thief = await g.add('thief');
  await openNight(db, g.gameId);
  const [chef, empath, monk, poisoner] = g.seats;
  await g.act({ kind: 'bureaucrat', seatId: bureaucrat.seatId, targetSeatId: chef.id });
  await expect(g.act({ kind: 'thief', seatId: thief.seatId, targetSeatId: thief.seatId })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await g.act({ kind: 'thief', seatId: thief.seatId, targetSeatId: chef.id });
  await dawn(db, g.gameId);

  const { nominationId } = await addNomination(db, g.gameId, empath.id, poisoner.id);
  await setVotes(db, g.gameId, nominationId, { yesSeatIds: [chef.id, monk.id] });
  const day = await dayView(db, g.gameId);
  expect(day?.nominations[0].voteCount).toBe(-2);
  expect(day?.voteWeights).toEqual({ [chef.id]: -3 });

  await openNight(db, g.gameId);
  await dawn(db, g.gameId);
  const next = await addNomination(db, g.gameId, empath.id, poisoner.id);
  await setVotes(db, g.gameId, next.nominationId, { yesSeatIds: [chef.id, monk.id] });
  expect((await dayView(db, g.gameId))?.nominations[0].voteCount).toBe(2);
});

it('allows an execution to be redirected to a healthy Scapegoat on the same side', async () => {
  const g = await game('trouble-brewing');
  const scapegoat = await g.add('scapegoat');
  await g.startDay();
  const [chef, empath, monk, poisoner] = g.seats;
  const evil = await addNomination(db, g.gameId, chef.id, poisoner.id);
  await setVotes(db, g.gameId, evil.nominationId, { count: 3 });
  await expect(execute(db, g.gameId, evil.nominationId, { ...noSuccessor, substituteSeatId: scapegoat.seatId }))
    .rejects.toMatchObject({ code: 'BAD_REQUEST' });
  const good = await addNomination(db, g.gameId, empath.id, monk.id);
  await setVotes(db, g.gameId, good.nominationId, { count: 4 });
  await execute(db, g.gameId, good.nominationId, { ...noSuccessor, substituteSeatId: scapegoat.seatId });
  expect((await dayView(db, g.gameId))?.deathsToday).toContainEqual(expect.objectContaining({ seatId: scapegoat.seatId, cause: 'execution' }));
  expect((await listSeats(db, g.gameId)).find(s => s.id === monk.id)?.isAlive).toBe(true);
});

it('applies the Bureaucrat’s weight when players cast their votes from their phones', async () => {
  const g = await game('trouble-brewing', 'online');
  const bureaucrat = await g.add('bureaucrat');
  const [chef, empath, monk] = g.seats;
  await openNight(db, g.gameId);
  await g.act({ kind: 'bureaucrat', seatId: bureaucrat.seatId, targetSeatId: chef.id });
  await dawn(db, g.gameId);
  const { nominationId } = await addNomination(db, g.gameId, empath.id, monk.id);
  const startedAt = new Date();
  await startVote(db, g.gameId, nominationId, { now: startedAt });
  const before = await tableView(db, g.gameId, { now: startedAt });
  expect(before.online?.vote).toMatchObject({ voteCount: 0, settled: [] });
  expect(before.online?.vote).not.toHaveProperty('voteWeights');
  const seats = await listSeats(db, g.gameId);
  for (const [i] of seats.entries()) {
    const now = new Date(startedAt.getTime() + i + 1);
    const vote = await voteNow(db, g.gameId, 'D1', now);
    const voter = seats.find(s => s.id === vote?.clock.currentSeatId)!;
    await castVote(db, voter, nominationId, voter.id === chef.id, { now });
    if (voter.id === chef.id) {
      const after = await tableView(db, g.gameId, { now });
      expect(after.online?.vote).toMatchObject({ voteCount: 3 });
      expect(after.online?.vote?.settled.filter(v => v.yes)).toEqual([{ seatNumber: chef.seatNumber, yes: true }]);
      expect((await stView(db, g.gameId)).day?.nominations[0]).toMatchObject({ liveVoteCount: 3, yesSeatIds: [chef.id] });
    }
  }
  expect((await dayView(db, g.gameId))?.nominations[0]).toMatchObject({ voteCount: 3, phoneVote: 'closed' });
});

it('gives the Gunslinger one shot at a yes voter in the first counted vote', async () => {
  const g = await game('trouble-brewing');
  const shooter = await g.add('gunslinger');
  await g.startDay();
  const [chef, empath, monk, poisoner] = g.seats;
  const { nominationId } = await addNomination(db, g.gameId, chef.id, poisoner.id);
  await expect(g.act({ kind: 'gunslinger', seatId: shooter.seatId, targetSeatId: empath.id })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  await setVotes(db, g.gameId, nominationId, { yesSeatIds: [empath.id, monk.id] });
  await expect(g.act({ kind: 'gunslinger', seatId: shooter.seatId, targetSeatId: chef.id })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await g.act({ kind: 'gunslinger', seatId: shooter.seatId, targetSeatId: empath.id });
  await expect(g.act({ kind: 'gunslinger', seatId: shooter.seatId, targetSeatId: monk.id })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  expect((await dayView(db, g.gameId))?.deathsToday).toContainEqual(expect.objectContaining({ seatId: empath.id, cause: 'ability' }));
});

it('transfers a ghost vote to the Beggar, reveals only the donor side, and spends it once', async () => {
  const g = await game('trouble-brewing');
  const beggar = await g.add('beggar');
  await g.startDay();
  const [chef, empath, monk, poisoner] = g.seats;
  await markDeath(db, g.gameId, poisoner.id);
  const { nominationId } = await addNomination(db, g.gameId, chef.id, empath.id);
  await expect(setVotes(db, g.gameId, nominationId, { yesSeatIds: [beggar.seatId] })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  const beggarPhone = (await listSeats(db, g.gameId)).find(s => s.id === beggar.seatId)!;
  while (await revealNext(db, beggarPhone)) { /* Read the role and the dawn card first. */ }
  while (await revealNext(db, chef)) { /* The Chef also has their own dawn card. */ }
  await g.act({ kind: 'beggar', seatId: beggar.seatId, targetSeatId: poisoner.id });
  expect(await revealNext(db, beggarPhone)).toMatchObject({ text: expect.stringMatching(/P4.*Evil/i) });
  expect(await revealNext(db, chef)).toBeNull();
  await setVotes(db, g.gameId, nominationId, { yesSeatIds: [beggar.seatId] });
  const next = await addNomination(db, g.gameId, empath.id, monk.id);
  await expect(setVotes(db, g.gameId, next.nominationId, { yesSeatIds: [beggar.seatId] })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
});

it('restricts voting to the Voudon and dead seats, with no majority or token cost', async () => {
  const g = await game('bad-moon-rising');
  const voudon = await g.add('voudon');
  await g.startDay();
  const [sailor, innkeeper, fool, advocate] = g.seats;
  await markDeath(db, g.gameId, advocate.id);
  const { nominationId } = await addNomination(db, g.gameId, sailor.id, fool.id);
  await expect(setVotes(db, g.gameId, nominationId, { yesSeatIds: [innkeeper.id] })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await setVotes(db, g.gameId, nominationId, { yesSeatIds: [advocate.id] });
  expect((await dayView(db, g.gameId))?.nominations[0]).toMatchObject({ voteCount: 1, threshold: 1, onTheBlock: true });
  expect((await daySeats(db, g.gameId, 1)).find(s => s.seatId === advocate.id)?.ghostVoteUsed).toBe(false);
  expect((await listSeats(db, g.gameId)).find(s => s.id === voudon.seatId)?.isAlive).toBe(true);
});

it('lets only the Storyteller nominate with a healthy Bishop and requires an opposite-side nominee', async () => {
  const g = await game('bad-moon-rising');
  await g.add('bishop');
  await g.startDay();
  const [sailor, innkeeper, , advocate] = g.seats;
  await expect(addNomination(db, g.gameId, sailor.id, innkeeper.id)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await addNomination(db, g.gameId, null, innkeeper.id);
  await expect(openNight(db, g.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  await addNomination(db, g.gameId, null, advocate.id);
  await openNight(db, g.gameId);
});

it('lets the Judge stop the current execution and rejects a second use', async () => {
  const g = await game('bad-moon-rising');
  const judge = await g.add('judge');
  await g.startDay();
  const [sailor, innkeeper, fool, advocate] = g.seats;
  const { nominationId } = await addNomination(db, g.gameId, sailor.id, fool.id);
  await setVotes(db, g.gameId, nominationId, { count: 3 });
  await g.act({ kind: 'judge', seatId: judge.seatId, nominationId, passes: false });
  expect((await dayView(db, g.gameId))?.nominations[0].onTheBlock).toBe(false);
  const next = await addNomination(db, g.gameId, innkeeper.id, advocate.id);
  await expect(g.act({ kind: 'judge', seatId: judge.seatId, nominationId: next.nominationId, passes: true }))
    .rejects.toMatchObject({ code: 'INVALID_STATE' });
});

it('allows the Judge to execute the current nominee without a qualifying tally', async () => {
  const g = await game('bad-moon-rising');
  const judge = await g.add('judge');
  await g.startDay();
  const [nominator, , , nominee] = g.seats;
  const { nominationId } = await addNomination(db, g.gameId, nominator.id, nominee.id);
  await g.act({ kind: 'judge', seatId: judge.seatId, nominationId, passes: true });
  expect((await dayView(db, g.gameId))?.nominations[0]).toMatchObject({ executed: true, judgment: 'pass' });
  expect((await listSeats(db, g.gameId)).find(s => s.id === nominee.id)?.isAlive).toBe(false);
});

it('makes the Matron’s ordered swaps permanent and accepts only one group of swaps that day', async () => {
  const g = await game('bad-moon-rising');
  const matron = await g.add('matron');
  await g.startDay();
  const [first, second, third] = g.seats;
  const swap = { kind: 'matron', seatId: matron.seatId, pairs: [[first.id, second.id], [first.id, third.id]] } as const;
  await g.act(swap);
  const moved = await listSeats(db, g.gameId);
  expect(moved.slice(0, 3).map(s => s.id)).toEqual([second.id, third.id, first.id]);
  await expect(g.act(swap)).rejects.toMatchObject({ code: 'INVALID_STATE' });
});

it('lets the Butcher nominate someone again for a second independent execution', async () => {
  const g = await game('sects-and-violets');
  const butcher = await g.add('butcher');
  await g.startDay();
  const [clockmaker, dreamer, seamstress, witch] = g.seats;
  const earlier = await addNomination(db, g.gameId, clockmaker.id, witch.id);
  await setVotes(db, g.gameId, earlier.nominationId, { count: 1 });
  const first = await addNomination(db, g.gameId, butcher.seatId, seamstress.id);
  await setVotes(db, g.gameId, first.nominationId, { count: 5 });
  await execute(db, g.gameId, first.nominationId, noSuccessor);
  const extra = await addNomination(db, g.gameId, butcher.seatId, witch.id);
  await setVotes(db, g.gameId, extra.nominationId, { count: 3 });
  await execute(db, g.gameId, extra.nominationId, noSuccessor);
  expect((await dayView(db, g.gameId))?.deathsToday.map(d => d.seatId)).toEqual(expect.arrayContaining([seamstress.id, witch.id]));
  await expect(addNomination(db, g.gameId, butcher.seatId, dreamer.id)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
});

it('keeps a funny Deviant alive after a passing exile', async () => {
  const g = await game('sects-and-violets');
  const deviant = await g.add('deviant');
  await g.startDay();
  await g.act({ kind: 'deviant', seatId: deviant.seatId, funny: true });
  await recordExile(db, g.gameId, { travellerSeatId: deviant.seatId, calledBySeatId: null, supportCount: 4, survives: false });
  expect((await dayView(db, g.gameId))?.exiles[0].outcome).toBe('passed_survived');
  expect((await listSeats(db, g.gameId)).find(s => s.id === deviant.seatId)?.isAlive).toBe(true);
});

it('gives a good Apprentice a private Townsfolk ability and keeps the public Traveller role', async () => {
  const g = await game('bad-moon-rising');
  const apprentice = await g.add('apprentice');
  await openNight(db, g.gameId);
  await expect(g.act({ kind: 'apprentice', seatId: apprentice.seatId, characterId: 'assassin' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await g.act({ kind: 'apprentice', seatId: apprentice.seatId, characterId: 'chambermaid' });
  const seat = (await listSeats(db, g.gameId)).find(s => s.id === apprentice.seatId)!;
  expect(seat.currentCharacterId).toBe('traveller');
  const prompt = await openPrompt(db, seat);
  expect(prompt).toMatchObject({ count: 2, header: expect.stringContaining('Chambermaid') });
  expect(prompt?.allowSelf).toBe(false);
});

it('lets an Apprentice with the Fool’s ability survive exile and restores the protection on undo', async () => {
  const g = await game('bad-moon-rising');
  const apprentice = await g.add('apprentice');
  await openNight(db, g.gameId);
  await g.act({ kind: 'apprentice', seatId: apprentice.seatId, characterId: 'fool' });
  await dawn(db, g.gameId);
  const input = { travellerSeatId: apprentice.seatId, calledBySeatId: null, supportCount: 4, survives: false };
  const first = await recordExile(db, g.gameId, input);
  expect((await dayView(db, g.gameId))?.exiles[0].outcome).toBe('passed_survived');
  await undoExile(db, g.gameId, first.exileId);
  await recordExile(db, g.gameId, input);
  expect((await dayView(db, g.gameId))?.exiles[0].outcome).toBe('passed_survived');
  await openNight(db, g.gameId);
  await dawn(db, g.gameId);
  await recordExile(db, g.gameId, input);
  expect((await dayView(db, g.gameId))?.exiles[0].outcome).toBe('passed');
});

it('only tells the Harlot a character after consent and can resolve both deaths', async () => {
  const g = await game('sects-and-violets');
  const harlot = await g.add('harlot');
  await g.startDay();
  await openNight(db, g.gameId);
  const target = g.seats[0];
  const holder = (await listSeats(db, g.gameId)).find(s => s.id === harlot.seatId)!;
  while (await revealNext(db, holder)) { /* Clear the ordinary game cards before the ability card. */ }
  await g.act({ kind: 'harlot', seatId: harlot.seatId, targetSeatId: target.id });
  await expect(g.act({ kind: 'harlot_resolve', seatId: harlot.seatId, dies: true })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  await applyTravellerAbility(db, g.gameId, { kind: 'harlot_consent', seatId: harlot.seatId, accepts: true }, target.id);
  await g.act({ kind: 'harlot_resolve', seatId: harlot.seatId, dies: true });
  expect(await revealNext(db, holder)).toMatchObject({ text: expect.stringContaining('Clockmaker') });
  expect((await listSeats(db, g.gameId)).filter(s => s.id === target.id || s.id === holder.id).map(s => s.isAlive)).toEqual([false, false]);
});

it('restores a dead player’s night ability until dusk without resurrecting them', async () => {
  const g = await game('sects-and-violets');
  const collector = await g.add('bonecollector');
  await g.startDay();
  const seamstress = g.seatOf('seamstress');
  await markDeath(db, g.gameId, seamstress.id);
  await openNight(db, g.gameId);
  await g.act({ kind: 'bonecollector', seatId: collector.seatId, targetSeatId: seamstress.id });
  expect(await openPrompt(db, seamstress)).toMatchObject({ count: 2, title: expect.stringContaining('compare') });
  expect((await listSeats(db, g.gameId)).find(s => s.id === seamstress.id)?.isAlive).toBe(false);
  await dawn(db, g.gameId);
  await openNight(db, g.gameId);
  await expect(g.act({ kind: 'bonecollector', seatId: collector.seatId, targetSeatId: seamstress.id })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  expect(await openPrompt(db, seamstress)).not.toMatchObject({ count: 2 });
});

it('makes a Barista recipient healthy despite poison and tells them privately', async () => {
  const g = await game('sects-and-violets');
  const barista = await g.add('barista');
  await openNight(db, g.gameId);
  const dreamer = g.seatOf('dreamer');
  await db.query(
    "insert into status_effects (game_id, phase, player_id, effect) values ($1, 'N1', $2, 'poisoned')",
    [g.gameId, dreamer.playerId]);
  await g.act({ kind: 'barista', seatId: barista.seatId, targetSeatId: dreamer.id, mode: 'sober' });
  expect(await revealNext(db, dreamer)).toMatchObject({ text: expect.stringMatching(/sober and healthy/i) });
  await dawn(db, g.gameId);
  expect((await daySeats(db, g.gameId, 1)).find(s => s.seatId === dreamer.id)?.impaired).toBe(false);
});

it('runs both Barista-granted choices through the ordinary night engine', async () => {
  const g = await game('trouble-brewing');
  const barista = await g.add('barista');
  await openNight(db, g.gameId);
  const poisoner = g.seatOf('poisoner');
  await g.act({ kind: 'barista', seatId: barista.seatId, targetSeatId: poisoner.id, mode: 'repeat' });
  const first = await openPrompt(db, poisoner);
  await submitPrompt(db, poisoner, { promptId: first!.promptId, targetSeatIds: [g.seatOf('chef').id] });
  const second = await openPrompt(db, poisoner);
  expect(second?.header).toMatch(/second time/);
  await submitPrompt(db, poisoner, { promptId: second!.promptId, targetSeatIds: [g.seatOf('empath').id] });
  expect(await openPrompt(db, poisoner)).toBeNull();
  await dawn(db, g.gameId);
  const impaired = (await daySeats(db, g.gameId, 1)).filter(s => s.impaired).map(s => s.seatId);
  expect(impaired).toEqual(expect.arrayContaining([g.seatOf('chef').id, g.seatOf('empath').id]));
});

it('marks a Barista recipient for true information in a Storyteller-run Vortox game', async () => {
  const g = await startedGame(db, ['clockmaker', 'dreamer', 'seamstress', 'witch', 'vortox'], { scriptId: 'sects-and-violets' });
  const barista = await addTraveller(db, g.gameId, { playerName: 'Barista', alignment: 'good', travellerType: 'barista' });
  await openNight(db, g.gameId);
  const clockmaker = g.seatOf('clockmaker');
  await applyTravellerAbility(db, g.gameId, { kind: 'barista', seatId: barista.seatId, targetSeatId: clockmaker.id, mode: 'sober' });
  expect((await stView(db, g.gameId)).seats.find(s => s.id === clockmaker.id)?.baristaTruth).toBe(true);
  expect(await revealNext(db, clockmaker)).toMatchObject({ text: expect.stringMatching(/information is true/i) });
});

it('rejects a false clue for a sober Barista recipient using an app-checked role', async () => {
  const g = await game('trouble-brewing');
  const barista = await g.add('barista');
  await openNight(db, g.gameId);
  const chef = g.seatOf('chef');
  await g.act({ kind: 'barista', seatId: barista.seatId, targetSeatId: chef.id, mode: 'sober' });
  await expect(sendInfo(db, g.gameId, chef.id, { draft: { type: 'number', number: 0 } })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await sendInfo(db, g.gameId, chef.id, { draft: { type: 'number', number: 1 } });
});

it('allows a Barista-assisted Fool to survive two deaths within the same day', async () => {
  const g = await game('bad-moon-rising');
  const barista = await g.add('barista');
  const shooter = await g.add('gunslinger');
  await openNight(db, g.gameId);
  const [sailor, innkeeper, fool] = g.seats;
  await g.act({ kind: 'barista', seatId: barista.seatId, targetSeatId: fool.id, mode: 'repeat' });
  await dawn(db, g.gameId);
  const first = await addNomination(db, g.gameId, sailor.id, fool.id);
  await setVotes(db, g.gameId, first.nominationId, { yesSeatIds: [sailor.id, innkeeper.id, fool.id, shooter.seatId] });
  await g.act({ kind: 'gunslinger', seatId: shooter.seatId, targetSeatId: fool.id });
  await execute(db, g.gameId, first.nominationId, noSuccessor);
  expect((await listSeats(db, g.gameId)).find(s => s.id === fool.id)?.isAlive).toBe(true);
  await openNight(db, g.gameId);
  await dawn(db, g.gameId);
  const second = await addNomination(db, g.gameId, sailor.id, fool.id);
  await setVotes(db, g.gameId, second.nominationId, { count: 4 });
  await execute(db, g.gameId, second.nominationId, noSuccessor);
  expect((await listSeats(db, g.gameId)).find(s => s.id === fool.id)?.isAlive).toBe(false);
});

it('applies the Matron chat restriction to existing chats as well as new chats', async () => {
  const g = await game('bad-moon-rising', 'online');
  await g.startDay();
  const [first, second, third] = g.seats;
  const chat = await openConversation(db, g.gameId, first, [third.id]);
  await g.add('matron');
  await expect(postMessage(db, g.gameId, { seat: first }, { conversationId: chat.conversationId, body: 'Hello' }))
    .rejects.toMatchObject({ code: 'INVALID_STATE' });
  await expect(openConversation(db, g.gameId, first, [second.id])).resolves.toHaveProperty('conversationId');
});
