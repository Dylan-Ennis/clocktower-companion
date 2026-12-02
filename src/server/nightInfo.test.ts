import { createTestDb } from '@/server/testDb';
import { suggestInfo } from '@/lib/rules/info';
import { dawn, openNight } from '@/server/night';
import { loadInfoContext, sendInfo, sendTeamInfo, sentInfoFor } from '@/server/nightInfo';
import { phoneView } from '@/server/phone';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
const TEN = ['monk', 'ravenkeeper', 'soldier', 'mayor', 'empath', 'chef', 'washerwoman', 'poisoner', 'scarletwoman', 'imp'];
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);
const rows = async () =>
  (await db.query<{ player_id: string; info_type: string; info_text: string; info_is_true: string; released_at: string | null }>(
    `select player_id, info_type, info_text, info_is_true, released_at from info_given
     where game_id = $1 and info_type not in ('role', 'role_reminder') order by sent_at`, [g.gameId])).rows;

beforeEach(async () => {
  db = await createTestDb();
  g = await startedGame(db, TEN);
  await openNight(db, g.gameId);
});

describe('sendInfo', () => {
  it('sends the suggestion, marked true, with its sentence', async () => {
    const ww = g.seatOf('washerwoman');
    const ctx = await loadInfoContext(db, g.gameId, 'N1', ww.id);
    const draft = suggestInfo('washerwoman', ctx)!;
    const r = await sendInfo(db, g.gameId, ww.id, { draft });
    expect(r.ring).toHaveLength(1);
    const [row] = await rows();
    expect(row).toMatchObject({ player_id: ww.playerId, info_type: 'two_players_one_character', info_is_true: 'true', released_at: null });
    expect(row.info_text).toBe('One of P1 or P2 is the Monk.');
  });

  it('marks wrong info false', async () => {
    const ww = g.seatOf('washerwoman');
    await sendInfo(db, g.gameId, ww.id, { draft: { type: 'two_players_one_character', playerSeatIds: [g.seatOf('empath').id, g.seatOf('chef').id], characterId: 'monk' } });
    expect((await rows())[0].info_is_true).toBe('false');
  });

  it('replaces unreleased info when sent again (Review Focus 3)', async () => {
    const chef = g.seatOf('chef');
    await sendInfo(db, g.gameId, chef.id, { draft: { type: 'number', number: 0 } });
    await sendInfo(db, g.gameId, chef.id, { draft: { type: 'number', number: 1 } });
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0].info_text).toBe('There is 1 pair of evil players sitting next to each other.');
    await dawn(db, g.gameId);
    expect((await errOf(sendInfo(db, g.gameId, chef.id, { draft: { type: 'number', number: 2 } })))?.code).toBe('INVALID_STATE');
  });

  it('refuses players who get no info, and malformed drafts', async () => {
    expect((await errOf(sendInfo(db, g.gameId, g.seatOf('monk').id, { draft: { type: 'number', number: 0 } })))?.code).toBe('INVALID_STATE');
    expect((await errOf(sendInfo(db, g.gameId, g.seatOf('chef').id, { draft: { type: 'number', number: -1 } })))?.code).toBe('BAD_REQUEST');
    expect((await errOf(sendInfo(db, g.gameId, g.seatOf('empath').id, { draft: { type: 'grimoire' } })))?.code).toBe('BAD_REQUEST');
  });

  it('gives no phone a hint before dawn', async () => {
    await sendInfo(db, g.gameId, g.seatOf('chef').id, { draft: { type: 'number', number: 0 } });
    for (const s of g.seats) expect((await phoneView(db, s)).screen).toBe('prompt_ready');
  });

  it('is listed for the Storyteller by seat', async () => {
    await sendInfo(db, g.gameId, g.seatOf('chef').id, { draft: { type: 'number', number: 0 } });
    const sent = await sentInfoFor(db, g.gameId, 'N1');
    expect(sent.get(g.seatOf('chef').id)).toEqual([
      { infoType: 'number', text: 'There are 0 pairs of evil players sitting next to each other.', truth: 'false', released: false, draft: { type: 'number', number: 0 } },
    ]);
  });
});

describe('sendTeamInfo', () => {
  it('tells the Minions their Demon and the Demon its Minions and bluffs', async () => {
    await sendTeamInfo(db, g.gameId, 'minion_info');
    await sendTeamInfo(db, g.gameId, 'demon_info');
    const all = await rows();
    const minion = all.filter(r => r.info_type === 'minion_info');
    expect(minion.map(r => r.player_id).sort()).toEqual([g.seatOf('poisoner').playerId, g.seatOf('scarletwoman').playerId].sort());
    expect(minion.find(r => r.player_id === g.seatOf('poisoner').playerId)?.info_text).toBe('Your Demon is P10. Your fellow Minions: P9.');
    const demon = all.filter(r => r.info_type === 'demon_info');
    expect(demon).toHaveLength(1);
    expect(demon[0].info_text).toMatch(/^Your Minions: P8, P9\. Three characters not in play: \w+/);
    await sendTeamInfo(db, g.gameId, 'minion_info');
    expect((await rows()).filter(r => r.info_type === 'minion_info')).toHaveLength(2);
  });

  it('is only for the first night', async () => {
    await dawn(db, g.gameId);
    await openNight(db, g.gameId);
    expect((await errOf(sendTeamInfo(db, g.gameId, 'minion_info')))?.code).toBe('INVALID_STATE');
  });
});

describe('the Spy', () => {
  it('is sent the whole grimoire', async () => {
    const spyGame = await startedGame(db, ['monk', 'empath', 'chef', 'washerwoman', 'soldier', 'spy', 'imp']);
    await openNight(db, spyGame.gameId);
    await sendInfo(db, spyGame.gameId, spyGame.seatOf('spy').id, { draft: { type: 'grimoire' } });
    const { rows: [r] } = await db.query<{ info_text: string; info_is_true: string }>(
      `select info_text, info_is_true from info_given where game_id = $1 and info_type = 'grimoire'`, [spyGame.gameId]);
    expect(r.info_text.split('\n')).toHaveLength(7);
    expect(r.info_text.split('\n')[6]).toBe('7. P7: Imp');
    expect(r.info_is_true).toBe('n_a');
  });
});
