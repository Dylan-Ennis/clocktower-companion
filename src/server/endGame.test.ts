import { createTestDb } from '@/server/testDb';
import { addNomination, execute, markDeath, setGhostVote, setVotes } from '@/server/day';
import { toDay1 } from '@/server/dayTestKit';
import { endGame, winSuggestion } from '@/server/endGame';
import { dawn, openNight } from '@/server/night';
import { sendInfo } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill } from '@/server/nightSt';
import { phoneView, revealNext } from '@/server/phone';
import { stView } from '@/server/stView';
import type { StartedGame } from '@/server/nightTestKit';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);
const id = (c: string) => g.seatOf(c).id;
const executeOnDay = async (by: string, of: string) => {
  const { nominationId } = await addNomination(db, g.gameId, id(by), id(of));
  await setVotes(db, g.gameId, nominationId, { count: 11 });
  await execute(db, g.gameId, nominationId, { scarletWomanTakesOver: false });
};

const lifeOf = async (seat: StartedGame['seats'][number]) => {
  const v = await phoneView(db, seat);
  return 'life' in v ? v.life : null;
};

beforeEach(async () => {
  db = await createTestDb();
  g = await toDay1(db);
});

describe('winSuggestion', () => {
  it('good wins when the Imp is executed and nobody takes over', async () => {
    await executeOnDay('chef', 'imp');
    expect(await winSuggestion(db, g.gameId)).toEqual({ win: { team: 'good', reason: 'demon_executed' }, mayorHint: false });
  });
  it('evil wins when the Saint is executed', async () => {
    await executeOnDay('chef', 'saint');
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'evil', reason: 'saint_executed' });
  });
  it('evil wins with two alive', async () => {
    for (const c of ['washerwoman', 'slayer', 'virgin', 'chef', 'empath', 'mayor', 'soldier', 'saint', 'poisoner']) await markDeath(db, g.gameId, id(c));
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'evil', reason: 'final_two' });
  });
  it('evil wins by execution when the wrong player is voted out with three left', async () => {
    for (const c of ['washerwoman', 'slayer', 'virgin', 'empath', 'mayor', 'soldier', 'saint', 'poisoner']) await markDeath(db, g.gameId, id(c));
    await executeOnDay('scarletwoman', 'chef');
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'evil', reason: 'final_two_by_execution' });
  });
  it('evil wins by the kill when the Demon kills down to two at night', async () => {
    for (const c of ['washerwoman', 'slayer', 'virgin', 'empath', 'mayor', 'soldier', 'saint', 'poisoner']) await markDeath(db, g.gameId, id(c));
    await openNight(db, g.gameId); // night 2, three alive: Chef, Scarlet Woman, Imp
    const imp = g.seatOf('imp');
    const p = (await openPrompt(db, imp))!;
    await submitPrompt(db, imp, { promptId: p.promptId, targetSeatIds: [id('chef')] });
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    await dawn(db, g.gameId);
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'evil', reason: 'final_two_by_kill' });
  });
  it('is nothing while the game goes on', async () => {
    expect(await winSuggestion(db, g.gameId)).toEqual({ win: null, mayorHint: false });
  });
});

describe('endGame', () => {
  it('records the result and every phone shows it', async () => {
    await executeOnDay('chef', 'imp');
    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'demon_executed', notes: 'Close one' });
    const { rows: [game] } = await db.query<Record<string, unknown>>(
      'select status, winning_team, win_reason, notes, final_day, final_alive_count, ended_at is not null as ended from games where id = $1', [g.gameId]);
    expect(game).toEqual({ status: 'ended', winning_team: 'good', win_reason: 'demon_executed', notes: 'Close one', final_day: 1, final_alive_count: 10, ended: true });
    const { rows: seats } = await db.query<{ final_character_id: string; final_alignment: string; survived: boolean }>(
      'select final_character_id, final_alignment, survived from seats where id = $1', [id('imp')]);
    expect(seats[0]).toEqual({ final_character_id: 'imp', final_alignment: 'evil', survived: false });
    for (const s of g.seats) expect(await phoneView(db, s)).toEqual({ screen: 'ended', displayName: s.displayName, winningTeam: 'good', nextRoomCode: null });
    expect((await stView(db, g.gameId)).end?.result).toEqual({ team: 'good', reason: 'demon_executed', notes: 'Close one' });
    expect((await errOf(endGame(db, g.gameId, { winningTeam: 'evil', winReason: 'other', notes: null })))?.code).toBe('INVALID_STATE');
  });

  it.each(['final_two_by_kill', 'final_two_by_execution'] as const)('saves the reason %s', async reason => {
    await endGame(db, g.gameId, { winningTeam: 'evil', winReason: reason, notes: null });
    expect((await stView(db, g.gameId)).end.result).toEqual({ team: 'evil', reason, notes: null });
  });
  it('stops everything afterwards (Review Focus 5)', async () => {
    await openNight(db, g.gameId);
    const p = (await openPrompt(db, g.seatOf('chef')))!;
    await endGame(db, g.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
    expect((await errOf(openNight(db, g.gameId)))?.code).toBe('INVALID_STATE');
    expect((await errOf(dawn(db, g.gameId)))?.code).toBe('INVALID_STATE');
    expect((await errOf(addNomination(db, g.gameId, id('chef'), id('imp'))))?.code).toBe('INVALID_STATE');
    expect((await errOf(sendInfo(db, g.gameId, id('chef'), { draft: { type: 'number', number: 0 } })))?.code).toBe('INVALID_STATE');
    expect((await errOf(submitPrompt(db, g.seatOf('chef'), { promptId: p.promptId, targetSeatIds: [id('imp')] })))?.code).toBe('PROMPT_CLOSED');
  });
});

describe('a phone’s life line (Review Focus 3)', () => {
  it('shows a night death only after dawn, then the ghost vote', async () => {
    await openNight(db, g.gameId);
    const imp = g.seatOf('imp');
    const p = (await openPrompt(db, imp))!;
    await submitPrompt(db, imp, { promptId: p.promptId, targetSeatIds: [id('chef')] });
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    expect(await lifeOf(g.seatOf('chef'))).toEqual({ dead: false, ghostVoteUsed: false });
    await dawn(db, g.gameId);
    await revealNext(db, g.seatOf('chef'));
    expect(await lifeOf(g.seatOf('chef'))).toEqual({ dead: true, ghostVoteUsed: false });
    await setGhostVote(db, g.gameId, id('chef'), true);
    expect(await lifeOf(g.seatOf('chef'))).toEqual({ dead: true, ghostVoteUsed: true });
  });
  it('shows a day death at once', async () => {
    await executeOnDay('chef', 'mayor');
    expect(await lifeOf(g.seatOf('mayor'))).toEqual({ dead: true, ghostVoteUsed: false });
  });
});
