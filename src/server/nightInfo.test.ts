import { createTestDb } from '@/server/testDb';
import { suggestInfo, type RavenPreset } from '@/lib/rules/info';
import { markDeath } from '@/server/day';
import { dawn, openNight } from '@/server/night';
import { loadInfoContext, sendInfo, sendTeamInfo, sentInfoFor, setRavenPreset, writeStepInfo } from '@/server/nightInfo';
import { draftOf, SHOWN_LISTS_SQL } from '@/server/nightLoad';
import { nightView, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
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

describe('Bad Moon Rising info', () => {
  const allowBefore = process.env.ALLOW_UNRELEASED_SCRIPTS;
  beforeAll(() => { process.env.ALLOW_UNRELEASED_SCRIPTS = '1'; });
  afterAll(() => {
    if (allowBefore === undefined) delete process.env.ALLOW_UNRELEASED_SCRIPTS;
    else process.env.ALLOW_UNRELEASED_SCRIPTS = allowBefore;
  });
  const BMR = 'bad-moon-rising';
  // Night 1 cast: 12 players, 7 Townsfolk, 2 Outsiders, 2 Minions, the Demon. Evil: the Godfather (4), the Devil's Advocate (7), the Pukka (8).
  const FIRST = ['grandmother', 'chambermaid', 'sailor', 'godfather', 'lunatic', 'goon', 'devilsadvocate', 'pukka', 'innkeeper', 'tealady', 'pacifist', 'fool'];
  // Night 2 cast: 10 players. The Mastermind has nothing to do at night; the Po is the Demon.
  const SECOND = ['sailor', 'innkeeper', 'chambermaid', 'grandmother', 'mastermind', 'po', 'devilsadvocate', 'tealady', 'pacifist', 'fool'];
  const id = (c: string) => g.seatOf(c).id;
  const effectRows = async () =>
    (await db.query<{ phase: string; player_id: string; effect: string; ends_phase: string | null; source_player_id: string | null; source_character_id: string | null; step_action_id: string | null }>(
      `select phase, player_id, effect::text as effect, ends_phase, source_player_id, source_character_id, step_action_id
       from status_effects where game_id = $1 and effect = 'grandchild'`, [g.gameId])).rows;
  const nightTwo = async () => {
    g = await startedGame(db, SECOND, { scriptId: BMR });
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
  };
  const choose = async (who: string, ...targets: string[]) => {
    const p = (await openPrompt(db, g.seatOf(who)))!;
    await submitPrompt(db, g.seatOf(who), { promptId: p.promptId, targetSeatIds: targets.map(id) });
  };
  const chambermaidSays = async () => {
    const ctx = await loadInfoContext(db, g.gameId, 'N2', id('chambermaid'));
    return { draft: suggestInfo('chambermaid', ctx), woke: ctx.wokeTonightSeatIds };
  };

  describe('the Grandmother', () => {
    beforeEach(async () => {
      g = await startedGame(db, FIRST, { scriptId: BMR });
      await openNight(db, g.gameId);
    });
    const suggested = async () => {
      const ctx = await loadInfoContext(db, g.gameId, 'N1', id('grandmother'));
      return suggestInfo('grandmother', ctx) as { type: 'character'; characterId: string; playerSeatId: string };
    };

    it('sending her info marks the grandchild for good, tied to her and her character', async () => {
      const draft = await suggested();
      await sendInfo(db, g.gameId, id('grandmother'), { draft });
      const [e, ...more] = await effectRows();
      expect(more).toEqual([]);
      expect(e).toMatchObject({
        phase: 'N1', effect: 'grandchild', ends_phase: null, source_player_id: g.seatOf('grandmother').playerId,
        source_character_id: 'grandmother', step_action_id: null,
      });
      expect(e.player_id).toBe(g.seats.find(s => s.id === draft.playerSeatId)!.playerId);
      expect((await rows()).find(r => r.player_id === g.seatOf('grandmother').playerId)).toMatchObject({ info_type: 'character', info_is_true: 'true' });
    });

    it('sending again with another player moves the mark', async () => {
      const first = await suggested();
      await sendInfo(db, g.gameId, id('grandmother'), { draft: first });
      const other = ['sailor', 'goon', 'innkeeper'].map(c => g.seatOf(c)).find(s => s.id !== first.playerSeatId)!;
      const character = FIRST[g.seats.indexOf(other)];
      await sendInfo(db, g.gameId, id('grandmother'), { draft: { type: 'character', characterId: character, playerSeatId: other.id } });
      expect((await effectRows()).map(e => e.player_id)).toEqual([other.playerId]);
    });

    it('a poisoned Grandmother may be told anything, and nobody is marked', async () => {
      await setPoisonOverride(db, g.gameId, id('grandmother'), true);
      await sendInfo(db, g.gameId, id('grandmother'), { draft: await suggested() });
      expect(await effectRows()).toEqual([]);
    });

    it('a Grandmother made healthy again marks the grandchild when her info is sent again', async () => {
      await setPoisonOverride(db, g.gameId, id('grandmother'), true);
      await sendInfo(db, g.gameId, id('grandmother'), { draft: await suggested() });
      await setPoisonOverride(db, g.gameId, id('grandmother'), false);
      await sendInfo(db, g.gameId, id('grandmother'), { draft: await suggested() });
      expect(await effectRows()).toHaveLength(1);
    });

    it('a grandmother killed tonight takes the mark with her info', async () => {
      await sendInfo(db, g.gameId, id('grandmother'), { draft: await suggested() });
      await markDeath(db, g.gameId, id('grandmother'), { demonKill: false, scarletWomanTakesOver: false });
      await dawn(db, g.gameId);
      expect(await effectRows()).toEqual([]);
      expect((await rows()).filter(r => r.player_id === g.seatOf('grandmother').playerId && r.info_type === 'character')).toEqual([]);
    });

    it('Dawn sends her suggestion when the Storyteller did not, with the mark', async () => {
      const draft = await suggested();
      await dawn(db, g.gameId);
      expect(await revealNext(db, g.seatOf('grandmother'))).toMatchObject({ kind: 'info', text: expect.stringMatching(/^Your grandchild is P\d+, the /) });
      expect((await effectRows()).map(e => e.player_id)).toEqual([g.seats.find(s => s.id === draft.playerSeatId)!.playerId]);
    });

    it('a Grandmother made drunk after she was told loses the mark at Dawn', async () => {
      await sendInfo(db, g.gameId, id('grandmother'), { draft: await suggested() });
      expect(await effectRows()).toHaveLength(1);
      await setPoisonOverride(db, g.gameId, id('grandmother'), true);
      await dawn(db, g.gameId);
      expect(await effectRows()).toEqual([]);
    });
  });

  describe('the Godfather', () => {
    beforeEach(async () => {
      g = await startedGame(db, FIRST, { scriptId: BMR });
      await openNight(db, g.gameId);
    });
    const listSent = async (who: string) => (await sentInfoFor(db, g.gameId, 'N1')).get(id(who))!.find(i => i.infoType === 'characters')!.draft;
    it('is sent the Outsiders in play, and the whole list comes back for the Storyteller', async () => {
      const draft = suggestInfo('godfather', await loadInfoContext(db, g.gameId, 'N1', id('godfather')))!;
      expect(draft).toEqual({ type: 'characters', characterIds: ['lunatic', 'goon'] });
      await sendInfo(db, g.gameId, id('godfather'), { draft });
      const [row] = (await rows()).filter(r => r.player_id === g.seatOf('godfather').playerId);
      expect(row).toMatchObject({ info_type: 'characters', info_text: 'The Outsiders in play: Lunatic, Goon.', info_is_true: 'true' });
      expect(await listSent('godfather')).toEqual(draft);
    });
    it('sending again replaces the list', async () => {
      await sendInfo(db, g.gameId, id('godfather'), { draft: { type: 'characters', characterIds: ['goon'] } });
      await sendInfo(db, g.gameId, id('godfather'), { draft: { type: 'characters', characterIds: ['lunatic', 'goon'] } });
      expect((await rows()).filter(r => r.info_type === 'characters')).toHaveLength(1);
      expect(await listSent('godfather')).toEqual({ type: 'characters', characterIds: ['lunatic', 'goon'] });
    });
    it('a wrong list is marked false', async () => {
      await sendInfo(db, g.gameId, id('godfather'), { draft: { type: 'characters', characterIds: ['goon', 'tinker'] } });
      expect((await rows()).find(r => r.info_type === 'characters')!.info_is_true).toBe('false');
    });
    it('reaches his phone at dawn', async () => {
      await dawn(db, g.gameId);
      expect(await revealNext(db, g.seatOf('godfather'))).toEqual({ kind: 'info', text: 'The Outsiders in play: Lunatic, Goon.' });
    });
  });

  describe('whole lists in the row', () => {
    beforeEach(async () => {
      g = await startedGame(db, FIRST, { scriptId: BMR });
      await openNight(db, g.gameId);
    });
    const listColumns = async (infoType: string, who: string) =>
      (await db.query<{ shown_player_ids: string[] | null; shown_character_ids: string[] | null; shown_character_id: string | null }>(
        `select shown_player_ids, shown_character_ids, shown_character_id from info_given
         where game_id = $1 and player_id = $2 and info_type = $3`, [g.gameId, g.seatOf(who).playerId, infoType])).rows;

    it("a Godfather's list is saved whole, in order, and read back from the row alone", async () => {
      await sendInfo(db, g.gameId, id('godfather'), { draft: { type: 'characters', characterIds: ['goon', 'lunatic', 'tinker'] } });
      expect(await listColumns('characters', 'godfather')).toEqual([{ shown_player_ids: null, shown_character_ids: ['goon', 'lunatic', 'tinker'], shown_character_id: 'goon' }]);
      await db.query(`delete from events where game_id = $1 and type = 'info_sent'`, [g.gameId]);
      expect((await sentInfoFor(db, g.gameId, 'N1')).get(id('godfather'))!.find(i => i.infoType === 'characters')!.draft)
        .toEqual({ type: 'characters', characterIds: ['goon', 'lunatic', 'tinker'] });
    });

    it('an empty list is a list, not nothing', async () => {
      await sendInfo(db, g.gameId, id('godfather'), { draft: { type: 'characters', characterIds: [] } });
      expect((await listColumns('characters', 'godfather'))[0]).toMatchObject({ shown_character_ids: [] });
      expect((await sentInfoFor(db, g.gameId, 'N1')).get(id('godfather'))!.find(i => i.infoType === 'characters')!.draft).toEqual({ type: 'characters', characterIds: [] });
    });

    it("the Lunatic's minions shown and bluffs shown are saved whole; the real Demon info and the Demon's players row have their own", async () => {
      const draft = { type: 'demon_info' as const, minionSeatIds: [id('sailor'), id('goon')], bluffIds: ['monk', 'mayor', 'soldier'] };
      await sendInfo(db, g.gameId, id('lunatic'), { draft });
      expect(await listColumns('demon_info', 'lunatic')).toEqual([{
        shown_player_ids: [g.seatOf('sailor').playerId, g.seatOf('goon').playerId], shown_character_ids: ['monk', 'mayor', 'soldier'], shown_character_id: null,
      }]);
      expect((await sentInfoFor(db, g.gameId, 'N1')).get(id('lunatic'))![0].draft).toEqual(draft);
      // The real Demon's info and "Your Lunatic is" are rows too: the first has no lists, the second its player.
      expect(await listColumns('demon_info', 'pukka')).toEqual([{ shown_player_ids: null, shown_character_ids: null, shown_character_id: null }]);
      expect(await listColumns('players', 'pukka')).toEqual([{ shown_player_ids: [g.seatOf('lunatic').playerId], shown_character_ids: null, shown_character_id: 'lunatic' }]);
    });

    it('rows with no list leave both columns null', async () => {
      await sendInfo(db, g.gameId, id('chambermaid'), { draft: { type: 'number', number: 0 } });
      const { rows } = await db.query(`select 1 from info_given where game_id = $1 and info_type in ('number', 'role', 'minion_info', 'nothing') and (shown_player_ids is not null or shown_character_ids is not null)`, [g.gameId]);
      expect(rows).toEqual([]);
    });

    it('a step may send a list of characters and three or more players', async () => {
      const { rows: [a] } = await db.query<{ id: string }>(
        `insert into night_actions (game_id, phase, player_id, character_id_used) values ($1, 'N1', $2, 'sailor') returning id`, [g.gameId, g.seatOf('sailor').playerId]);
      const players = { type: 'players' as const, playerSeatIds: [id('sailor'), id('goon'), id('tealady')], characterId: 'goon' };
      const characters = { type: 'characters' as const, characterIds: ['goon', 'lunatic', 'tinker'] };
      await writeStepInfo(db, { gameId: g.gameId, phase: 'N1', stepActionId: a.id, sourceCharacterId: 'sailor' }, [
        { seatId: id('chambermaid'), draft: players }, { seatId: id('grandmother'), draft: characters }]);
      const { rows } = await db.query<Parameters<typeof draftOf>[0] & { seat_id: string }>(
        `select s.id as seat_id, i.info_type::text as info_type, null as p1, null as p2, i.shown_character_id, i.shown_number, ${SHOWN_LISTS_SQL}
         from info_given i join seats s on s.game_id = i.game_id and s.player_id = i.player_id
         where i.game_id = $1 and i.step_action_id = $2`, [g.gameId, a.id]);
      const byType = Object.fromEntries(rows.map(r => [r.info_type, draftOf(r)]));
      expect(byType).toEqual({ players, characters });
    });
  });

  describe("the Lunatic's fake Demon info", () => {
    beforeEach(async () => {
      g = await startedGame(db, FIRST, { scriptId: BMR });
      await openNight(db, g.gameId);
    });
    const demonRows = async () =>
      (await db.query<{ info_type: string; info_text: string; released_at: string | null; shown_player_1_id: string | null; shown_character_id: string | null }>(
        `select info_type::text as info_type, info_text, released_at::text as released_at, shown_player_1_id, shown_character_id from info_given
         where game_id = $1 and player_id = $2 and info_type in ('demon_info', 'players') order by info_type`, [g.gameId, g.seatOf('pukka').playerId])).rows;

    it('names as many players as there are real Minions, none of them a Minion or the Lunatic', async () => {
      const d = suggestInfo('lunatic', await loadInfoContext(db, g.gameId, 'N1', id('lunatic')))!;
      if (d.type !== 'demon_info') throw new Error('expected demon info');
      expect(d.minionSeatIds).toHaveLength(2);
      for (const s of d.minionSeatIds!) expect([id('godfather'), id('devilsadvocate'), id('lunatic')]).not.toContain(s);
      expect(d.bluffIds).toHaveLength(3);
    });

    it('is sent as its own info, apart from the real Demon info, and comes back with its lists', async () => {
      const d = suggestInfo('lunatic', await loadInfoContext(db, g.gameId, 'N1', id('lunatic')))!;
      await sendInfo(db, g.gameId, id('lunatic'), { draft: d });
      const sent = (await sentInfoFor(db, g.gameId, 'N1')).get(id('lunatic'))!;
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ infoType: 'demon_info', truth: 'n_a', draft: d, released: false });
      expect(sent[0].text).toMatch(/^Your Minions: P\d+, P\d+\. Three characters not in play: /);
      // The real Demon's info is untouched.
      expect((await demonRows()).filter(r => r.info_type === 'demon_info')).toHaveLength(1);
    });

    it('sending again replaces it, and it never blocks the real Demon info', async () => {
      const ctx = await loadInfoContext(db, g.gameId, 'N1', id('lunatic'));
      const d = suggestInfo('lunatic', ctx)!;
      await sendInfo(db, g.gameId, id('lunatic'), { draft: d });
      await sendInfo(db, g.gameId, id('lunatic'), { draft: { ...d, minionSeatIds: [id('chambermaid'), id('sailor')] } as typeof d });
      const mine = await db.query(`select 1 from info_given where game_id = $1 and player_id = $2 and info_type = 'demon_info'`, [g.gameId, g.seatOf('lunatic').playerId]);
      expect(mine.rows).toHaveLength(1);
      expect((await sentInfoFor(db, g.gameId, 'N1')).get(id('lunatic'))![0].text).toMatch(/^Your Minions: P2, P3\./);
    });

    it('reaches the Lunatic at dawn, as the Demon info does', async () => {
      await dawn(db, g.gameId);
      const card = await revealNext(db, g.seatOf('lunatic'));
      expect(card).toMatchObject({ kind: 'info', text: expect.stringMatching(/^Your Minions: .*Three characters not in play/) });
    });

    it('a Lunatic killed tonight gets no fake info, and the Demon keeps its own', async () => {
      await markDeath(db, g.gameId, id('lunatic'), { demonKill: false, scarletWomanTakesOver: false });
      await dawn(db, g.gameId);
      const { rows: mine } = await db.query(`select 1 from info_given where game_id = $1 and player_id = $2 and info_type = 'demon_info'`, [g.gameId, g.seatOf('lunatic').playerId]);
      expect(mine).toEqual([]);
      expect((await demonRows()).filter(r => r.info_type === 'demon_info')).toHaveLength(1);
    });

    it('the Demon is told who the Lunatic is, as a separate message released with its role', async () => {
      const mine = await demonRows();
      expect(mine.map(r => r.info_type)).toEqual(['demon_info', 'players']);
      expect(mine[1]).toMatchObject({ info_text: 'Your Lunatic is P5.', shown_character_id: 'lunatic', shown_player_1_id: g.seatOf('lunatic').playerId });
      expect(mine.every(r => r.released_at !== null)).toBe(true);
      expect(mine[0].info_text).toMatch(/^Your Minions: P4, P7\./);
    });

    it('the Demon sees both messages on one role card', async () => {
      const fresh = await startedGame(db, FIRST, { scriptId: BMR, revealRoles: false });
      const card = await revealNext(db, fresh.seatOf('pukka'));
      expect(card).toMatchObject({ kind: 'role' });
      expect((card as { teamInfo: string }).teamInfo).toMatch(/^Your Minions: P4, P7\.[\s\S]*\n\nYour Lunatic is P5\.$/);
    });

    it('the Demon is told at the demon_info step too, once, and the Lunatic row does not count as "already shown"', async () => {
      await db.query(`delete from info_given where game_id = $1 and info_type in ('demon_info', 'players') and player_id = $2`, [g.gameId, g.seatOf('pukka').playerId]);
      await sendInfo(db, g.gameId, id('lunatic'), { draft: suggestInfo('lunatic', await loadInfoContext(db, g.gameId, 'N1', id('lunatic')))! });
      await sendTeamInfo(db, g.gameId, 'demon_info');
      const mine = await demonRows();
      expect(mine.map(r => [r.info_type, r.info_text.slice(0, 16)])).toEqual([['demon_info', 'Your Minions: P4'], ['players', 'Your Lunatic is ']]);
      expect(mine.every(r => r.released_at === null)).toBe(true);
      expect((await errOf(sendTeamInfo(db, g.gameId, 'demon_info')))?.code).toBe('INVALID_STATE');
    });

    it("shows on the Storyteller's night screen as the Lunatic's own, and not as the Demon info step being sent", async () => {
      const view = async () => (await nightView(db, g.gameId)).rows;
      const lunaticRow = async () => (await view()).find((r): r is NightRowCharacter => r.kind === 'character' && r.characterId === 'lunatic')!;
      const demonStep = async () => (await view()).find(r => r.kind === 'special' && r.step === 'demon_info');
      await db.query(`delete from info_given where game_id = $1 and info_type in ('demon_info', 'players') and player_id = $2`, [g.gameId, g.seatOf('pukka').playerId]);
      expect((await lunaticRow()).info).toMatchObject({ kind: 'lunatic', sent: null, suggestion: { type: 'demon_info' } });
      expect(await demonStep()).toMatchObject({ sent: false });
      const draft = (await lunaticRow()).info!.suggestion!;
      await sendInfo(db, g.gameId, id('lunatic'), { draft });
      expect((await lunaticRow()).info!.sent).toMatchObject({ infoType: 'demon_info', draft });
      expect(await demonStep()).toMatchObject({ sent: false });
      await sendTeamInfo(db, g.gameId, 'demon_info');
      expect(await demonStep()).toMatchObject({ sent: true });
    });

    it('is not given in a game under 7 players, to the Demon either', async () => {
      const six = await startedGame(db, ['lunatic', 'sailor', 'godfather', 'pukka', 'innkeeper', 'tealady'], { scriptId: BMR });
      await openNight(db, six.gameId);
      expect(suggestInfo('lunatic', await loadInfoContext(db, six.gameId, 'N1', six.seatOf('lunatic').id))).toBeNull();
      const { rows: told } = await db.query(`select 1 from info_given where game_id = $1 and info_type in ('demon_info', 'players')`, [six.gameId]);
      expect(told).toEqual([]);
    });
  });

  describe('the Chambermaid', () => {
    beforeEach(nightTwo);

    it('counts the Sailor and the Innkeeper, who each have a real prompt', async () => {
      await choose('chambermaid', 'sailor', 'innkeeper');
      expect(await chambermaidSays()).toMatchObject({ draft: { type: 'number', number: 2 }, woke: expect.arrayContaining([id('sailor'), id('innkeeper')]) });
    });

    it('does not count a Minion who only gets Minion info', async () => {
      await choose('chambermaid', 'sailor', 'mastermind');
      expect((await chambermaidSays()).draft).toEqual({ type: 'number', number: 1 });
    });

    it('does not count the Grandmother after the first night: she gets no info', async () => {
      await choose('chambermaid', 'grandmother', 'mastermind');
      expect((await chambermaidSays()).draft).toEqual({ type: 'number', number: 0 });
    });

    it('counts the Demon, unless it is exorcised', async () => {
      await choose('chambermaid', 'po', 'mastermind');
      expect((await chambermaidSays()).draft).toEqual({ type: 'number', number: 1 });
      // The Exorcist's pick, as an earlier step left it: lasts through tonight.
      await db.query(
        `insert into status_effects (game_id, phase, player_id, effect, ends_phase) values ($1, 'D1', $2, 'exorcised', 'N2')`,
        [g.gameId, g.seatOf('po').playerId]);
      expect((await chambermaidSays()).draft).toEqual({ type: 'number', number: 0 });
    });

    it('counts a poisoned or drunk player who woke, and a player who has not chosen yet', async () => {
      await setPoisonOverride(db, g.gameId, id('sailor'), true);
      await choose('chambermaid', 'sailor', 'innkeeper');
      expect((await chambermaidSays()).draft).toEqual({ type: 'number', number: 2 });
    });

    it('can be sent, and the sentence says so in our words', async () => {
      await choose('chambermaid', 'sailor', 'mastermind');
      await sendInfo(db, g.gameId, id('chambermaid'), { draft: (await chambermaidSays()).draft! });
      expect((await rows()).find(r => r.player_id === g.seatOf('chambermaid').playerId && r.info_type === 'number')).toMatchObject({
        info_type: 'number', info_is_true: 'true', info_text: '1 of the 2 players you chose woke tonight because of their own ability.',
      });
    });

    it('has nothing to suggest before she chooses', async () => {
      expect((await chambermaidSays()).draft).toBeNull();
    });
  });
});
