import { createTestDb } from '@/server/testDb';
import { suggestInfo, type RavenPreset } from '@/lib/rules/info';
import { markDeath } from '@/server/day';
import { dawn, openNight } from '@/server/night';
import { loadInfoContext, sendInfo, sendTeamInfo, sentInfoFor, setRavenPreset } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, reopenPrompt, sendTrigger } from '@/server/nightSt';
import { phoneView, revealNext } from '@/server/phone';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
const TEN = ['monk', 'ravenkeeper', 'soldier', 'mayor', 'empath', 'chef', 'washerwoman', 'poisoner', 'scarletwoman', 'imp'];
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);
const rows = async () =>
  (await db.query<{ player_id: string; info_type: string; info_text: string; info_is_true: string; released_at: string | null }>(
    `select player_id, info_type, info_text, info_is_true, released_at from info_given
     where game_id = $1 and info_type not in ('role', 'role_reminder', 'minion_info', 'demon_info') order by sent_at`, [g.gameId])).rows;
const teamRows = async () =>
  (await db.query<{ player_id: string; info_type: string; info_text: string; released_at: string | null }>(
    `select player_id, info_type, info_text, released_at from info_given
     where game_id = $1 and info_type in ('minion_info', 'demon_info') order by sent_at`, [g.gameId])).rows;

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
      { infoType: 'number', text: 'There are 0 pairs of evil players sitting next to each other.', truth: 'false', released: false, draft: { type: 'number', number: 0 }, counted: false },
    ]);
  });
});

describe('sendTeamInfo', () => {
  it('the Minions learn their Demon and the Demon its Minions and bluffs at Start, released with the role', async () => {
    const all = await teamRows();
    expect(all.every(r => r.released_at !== null)).toBe(true);
    const minion = all.filter(r => r.info_type === 'minion_info');
    expect(minion.map(r => r.player_id).sort()).toEqual([g.seatOf('poisoner').playerId, g.seatOf('scarletwoman').playerId].sort());
    expect(minion.find(r => r.player_id === g.seatOf('poisoner').playerId)?.info_text).toBe('Your Demon is P10. Your fellow Minions: P9.');
    const demon = all.filter(r => r.info_type === 'demon_info');
    expect(demon).toHaveLength(1);
    expect(demon[0].info_text).toMatch(/^Your Minions: P8, P9\. Three characters not in play: \w+/);
    // Already on their role cards: sending again is refused rather than doubled.
    expect((await errOf(sendTeamInfo(db, g.gameId, 'minion_info')))?.code).toBe('INVALID_STATE');
    expect((await teamRows()).filter(r => r.info_type === 'minion_info')).toHaveLength(2);
  });

  it('is only for the first night', async () => {
    await dawn(db, g.gameId);
    await openNight(db, g.gameId);
    expect((await errOf(sendTeamInfo(db, g.gameId, 'minion_info')))?.code).toBe('INVALID_STATE');
  });
});

describe('one card per dawn', () => {
  it('the Spy learns their Demon on the role card and the grimoire on the dawn card', async () => {
    const spyGame = await startedGame(db, ['monk', 'empath', 'chef', 'washerwoman', 'soldier', 'spy', 'imp'], { revealRoles: false });
    const role = await revealNext(db, spyGame.seatOf('spy'));
    expect(role).toMatchObject({ kind: 'role', characterName: 'Spy', teamInfo: 'Your Demon is P7.' });
    await openNight(db, spyGame.gameId);
    await sendInfo(db, spyGame.gameId, spyGame.seatOf('spy').id, { draft: { type: 'grimoire' } });
    await dawn(db, spyGame.gameId);
    const card = await revealNext(db, spyGame.seatOf('spy'));
    expect(card).toMatchObject({ kind: 'info' });
    expect((card as { text: string }).text).toMatch(/^1\. P1: Monk/);
    expect(await revealNext(db, spyGame.seatOf('spy'))).toBeNull();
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

describe('the Ravenkeeper preset and instant answer (Review Focus 2)', () => {
  // 11 players, 7/1/2/1, with a Spy and a Recluse.
  const ELEVEN = ['monk', 'ravenkeeper', 'soldier', 'mayor', 'empath', 'washerwoman', 'librarian', 'recluse', 'spy', 'poisoner', 'imp'];
  const answerFor = async (pick: string, preset: ((seat: (c: string) => string) => RavenPreset) | null) => {
    const r = await startedGame(db, ELEVEN);
    const id = (c: string) => r.seatOf(c).id;
    const choose = async (who: string, target: string) => {
      const p = (await openPrompt(db, r.seatOf(who)))!;
      await submitPrompt(db, r.seatOf(who), { promptId: p.promptId, targetSeatIds: [id(target)] });
    };
    await openNight(db, r.gameId);
    await dawn(db, r.gameId);
    for (const s of r.seats) await revealNext(db, s); // night 1's dawn cards
    await openNight(db, r.gameId);
    await choose('imp', 'ravenkeeper');
    await confirmKill(db, r.gameId, { outcome: 'kill_succeeded', diedSeatId: id('ravenkeeper'), newImpSeatId: null });
    if (preset) await setRavenPreset(db, r.gameId, id('ravenkeeper'), preset(id));
    await sendTrigger(db, r.gameId, id('ravenkeeper'));
    await choose('ravenkeeper', 'monk'); // the dusk decoy comes first
    await choose('ravenkeeper', pick);
    const { rows: [row] } = await db.query<{ shown_character_id: string; info_is_true: string; registered_as_note: string | null; info_text: string; released: boolean }>(
      `select shown_character_id, info_is_true, registered_as_note, info_text, released_at is not null as released
       from info_given where game_id = $1 and info_type = 'character'`, [r.gameId]);
    return { row, screen: (await phoneView(db, r.seatOf('ravenkeeper'))).screen, r, id };
  };
  const preset = (seat: (c: string) => string): RavenPreset => ({ default: 'imp', bySeat: { [seat('spy')]: 'spy', [seat('recluse')]: 'imp', [seat('imp')]: 'monk' } });

  it('with no preset, answers with the truth, held for their dawn card', async () => {
    const { row, screen } = await answerFor('imp', null);
    expect(row).toMatchObject({ shown_character_id: 'imp', info_is_true: 'true', released: false, info_text: 'P11 is the Imp.' });
    expect(screen).toBe('waiting');
  });
  it('picking the Spy uses the Spy entry', async () => {
    expect((await answerFor('spy', preset)).row).toMatchObject({ shown_character_id: 'spy', info_is_true: 'true' });
  });
  it('picking the real holder of the fake uses the backup', async () => {
    expect((await answerFor('imp', preset)).row).toMatchObject({ shown_character_id: 'monk', info_is_true: 'false' });
  });
  it('anyone else gets the main fake', async () => {
    expect((await answerFor('empath', preset)).row).toMatchObject({ shown_character_id: 'imp', info_is_true: 'false', registered_as_note: null });
  });
  it('a Recluse shown as evil is recorded as a registration call', async () => {
    expect((await answerFor('recluse', preset)).row).toMatchObject({ shown_character_id: 'imp', info_is_true: 'false', registered_as_note: 'Spy/Recluse registration' });
  });
  it('their answer is their dawn card, with no "Nothing new" after it', async () => {
    const { r } = await answerFor('empath', null);
    const rk = r.seatOf('ravenkeeper');
    expect(await revealNext(db, rk)).toBeNull();
    await dawn(db, r.gameId);
    expect(await revealNext(db, rk)).toEqual({ kind: 'info', text: 'P5 is the Empath.' });
    expect(await revealNext(db, rk)).toBeNull();
    const { rows } = await db.query<{ info_type: string }>(
      `select info_type from info_given where game_id = $1 and phase = 'N2' and player_id = $2 order by sent_at`, [r.gameId, rk.playerId]);
    expect(rows.map(x => x.info_type)).toEqual(['character']);
  });

  it('a Librarian switched from "no Outsiders" to a pair is left with one answer (review: critical)', async () => {
    const lib = await startedGame(db, ELEVEN);
    await openNight(db, lib.gameId);
    const seat = lib.seatOf('librarian').id;
    await sendInfo(db, lib.gameId, seat, { draft: { type: 'number', number: 0 } });
    await sendInfo(db, lib.gameId, seat, { draft: { type: 'two_players_one_character', playerSeatIds: [lib.seatOf('recluse').id, lib.seatOf('monk').id], characterId: 'recluse' } });
    const { rows } = await db.query<{ info_type: string }>(
      `select info_type from info_given where game_id = $1 and player_id = $2 and info_type not in ('role')`, [lib.gameId, lib.seatOf('librarian').playerId]);
    expect(rows.map(x => x.info_type)).toEqual(['two_players_one_character']);
  });

  it('can choose again before dawn, and the held answer goes with the old choice', async () => {
    const { r, id } = await answerFor('empath', null);
    await reopenPrompt(db, r.gameId, id('ravenkeeper'), 'triggered');
    const { rows } = await db.query(
      `select 1 from info_given where game_id = $1 and phase = 'N2' and info_type = 'character'`, [r.gameId]);
    expect(rows).toHaveLength(0);
    const rk = r.seatOf('ravenkeeper');
    const p = (await openPrompt(db, rk))!;
    await submitPrompt(db, rk, { promptId: p.promptId, targetSeatIds: [id('monk')] });
    await dawn(db, r.gameId);
    expect(await revealNext(db, rk)).toEqual({ kind: 'info', text: 'P1 is the Monk.' });
  });

  it('the preset is refused once they have chosen, or when it names an unknown character', async () => {
    const { r, id } = await answerFor('empath', null);
    expect((await errOf(setRavenPreset(db, r.gameId, id('ravenkeeper'), { default: 'correct', bySeat: {} })))?.code).toBe('INVALID_STATE');
    const fresh = await startedGame(db, ELEVEN);
    await openNight(db, fresh.gameId);
    const rk = fresh.seatOf('ravenkeeper').id;
    expect((await errOf(setRavenPreset(db, fresh.gameId, rk, { default: 'nobody', bySeat: {} })))?.code).toBe('BAD_REQUEST');
    expect((await errOf(setRavenPreset(db, fresh.gameId, rk, { default: 'correct', bySeat: { nope: 'imp' } })))?.code).toBe('BAD_REQUEST');
    expect((await errOf(setRavenPreset(db, fresh.gameId, fresh.seatOf('monk').id, { default: 'correct', bySeat: {} })))?.code).toBe('INVALID_STATE');
  });
});

describe('Dawn sends the info nobody sent', () => {
  it('each info row goes out as suggested, marked true', async () => {
    const ww = g.seatOf('washerwoman');
    const suggestion = suggestInfo('washerwoman', await loadInfoContext(db, g.gameId, 'N1', ww.id))!;
    await dawn(db, g.gameId);
    const card = await revealNext(db, ww);
    expect(card).toMatchObject({ kind: 'info' });
    expect(suggestion.type).toBe('two_players_one_character');
    const sent = (await rows()).filter(r => r.player_id === ww.playerId);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ info_type: 'two_players_one_character', info_is_true: 'true' });
    for (const c of ['chef', 'empath']) expect(await revealNext(db, g.seatOf(c))).toMatchObject({ kind: 'info' });
    expect(await revealNext(db, g.seatOf('monk'))).toMatchObject({ kind: 'nothing' });
  });
  it('an answer the ST saved is kept, not replaced', async () => {
    const chef = g.seatOf('chef');
    await sendInfo(db, g.gameId, chef.id, { draft: { type: 'number', number: 3 } });
    await dawn(db, g.gameId);
    expect(await revealNext(db, chef)).toEqual({ kind: 'info', text: 'There are 3 pairs of evil players sitting next to each other.' });
  });
  it('the Spy gets the grimoire', async () => {
    const spyGame = await startedGame(db, ['monk', 'empath', 'chef', 'washerwoman', 'soldier', 'spy', 'imp']);
    await openNight(db, spyGame.gameId);
    await dawn(db, spyGame.gameId);
    const card = await revealNext(db, spyGame.seatOf('spy'));
    expect((card as { text: string }).text).toMatch(/^1\. P1: Monk/);
  });
  it('a player the Demon killed tonight gets no info (they never woke)', async () => {
    const k = await startedGame(db, ['monk', 'empath', 'chef', 'washerwoman', 'soldier', 'poisoner', 'imp']);
    await openNight(db, k.gameId);
    await dawn(db, k.gameId);
    await openNight(db, k.gameId); // night 2
    const imp = k.seatOf('imp');
    const p = (await openPrompt(db, imp))!;
    await submitPrompt(db, imp, { promptId: p.promptId, targetSeatIds: [k.seatOf('empath').id] });
    await confirmKill(db, k.gameId, { outcome: 'kill_succeeded', diedSeatId: k.seatOf('empath').id, newImpSeatId: null });
    await dawn(db, k.gameId);
    const { rows: n2 } = await db.query(
      `select 1 from info_given where game_id = $1 and phase = 'N2' and player_id = $2 and info_type = 'number'`,
      [k.gameId, k.seatOf('empath').playerId]);
    expect(n2).toHaveLength(0);
  });
  describe('a player who died tonight gets no info, however it was saved', () => {
    let k: StartedGame;
    /** Night 2 of a 7-player game, with the Imp's choice of the Empath in. */
    beforeEach(async () => {
      k = await startedGame(db, ['monk', 'empath', 'chef', 'washerwoman', 'soldier', 'poisoner', 'imp']);
      await openNight(db, k.gameId);
      await dawn(db, k.gameId);
      await openNight(db, k.gameId);
      const imp = k.seatOf('imp');
      const p = (await openPrompt(db, imp))!;
      await submitPrompt(db, imp, { promptId: p.promptId, targetSeatIds: [k.seatOf('empath').id] });
    });
    const kill = () => confirmKill(db, k.gameId, { outcome: 'kill_succeeded', diedSeatId: k.seatOf('empath').id, newImpSeatId: null });
    const n2InfoOf = async (playerId: string) =>
      (await db.query(`select 1 from info_given where game_id = $1 and phase = 'N2' and player_id = $2 and info_type = 'number'`, [k.gameId, playerId])).rows;

    it('an answer the Storyteller saved before the kill is dropped at dawn', async () => {
      const empath = k.seatOf('empath');
      await sendInfo(db, k.gameId, empath.id, { draft: { type: 'number', number: 1 } });
      await kill();
      await dawn(db, k.gameId);
      expect(await n2InfoOf(empath.playerId)).toHaveLength(0);
      // Their dawn card for tonight is the same "Nothing new" everyone without info gets.
      const { rows: tonight } = await db.query<{ info_type: string; info_text: string }>(
        `select info_type, info_text from info_given where game_id = $1 and phase = 'N2' and player_id = $2`, [k.gameId, empath.playerId]);
      expect(tonight).toEqual([{ info_type: 'nothing', info_text: 'Nothing new for you tonight.' }]);
    });
    it('the Storyteller cannot save an answer for them after the kill', async () => {
      const empath = k.seatOf('empath');
      await kill();
      expect(await errOf(sendInfo(db, k.gameId, empath.id, { draft: { type: 'number', number: 1 } })))
        .toMatchObject({ code: 'INVALID_STATE', message: 'This player died tonight, so they get no info.' });
    });
    it('a player marked dead by hand tonight is treated the same', async () => {
      const empath = k.seatOf('empath');
      await sendInfo(db, k.gameId, empath.id, { draft: { type: 'number', number: 1 } });
      await markDeath(db, k.gameId, empath.id, { demonKill: false, scarletWomanTakesOver: false });
      await dawn(db, k.gameId);
      expect(await n2InfoOf(empath.playerId)).toHaveLength(0);
    });
    it('everyone still alive keeps the answer the Storyteller saved', async () => {
      const empath = k.seatOf('empath');
      await sendInfo(db, k.gameId, empath.id, { draft: { type: 'number', number: 2 } });
      await confirmKill(db, k.gameId, { outcome: 'blocked_by_monk', diedSeatId: null, newImpSeatId: null });
      await dawn(db, k.gameId);
      expect(await n2InfoOf(empath.playerId)).toHaveLength(1);
    });
  });
  it('a Fortune Teller who never chose gets "Nothing new"', async () => {
    const ft = await startedGame(db, ['fortuneteller', 'empath', 'chef', 'washerwoman', 'soldier', 'poisoner', 'imp']);
    await openNight(db, ft.gameId);
    await dawn(db, ft.gameId);
    expect(await revealNext(db, ft.seatOf('fortuneteller'))).toMatchObject({ kind: 'nothing' });
  });
});
