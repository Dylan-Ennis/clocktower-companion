import { createTestDb } from '@/server/testDb';
import { infoDraft } from '@/server/http';
import { suggestInfo, type RavenPreset } from '@/lib/rules/info';
import { addNomination, execute, markDeath, setVotes } from '@/server/day';
import { loadActiveEffects } from '@/server/effects';
import { dawn, openNight } from '@/server/night';
import { loadInfoContext, sendInfo, sendTeamInfo, sentInfoFor, setRavenPreset, writeStepInfo } from '@/server/nightInfo';
import { draftOf, SHOWN_LISTS_SQL } from '@/server/nightLoad';
import { nightView, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, reopenPrompt, sendTrigger } from '@/server/nightSt';
import { phoneView, revealNext } from '@/server/phone';
import { resendRole } from '@/server/setup';
import { confirmStep, undoGenericStep } from '@/server/steps';
import { resolution } from '@/lib/characters/abilities/resolution';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { stView } from '@/server/stView';
import type { Db } from '@/server/db';
import { addTraveller } from '@/server/travellers';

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

describe('Fortune Teller readings', () => {
  it('discards the old answer when the player chooses again and uses the new pair at dawn', async () => {
    const game = await startedGame(db, ['fortuneteller', 'chef', 'empath', 'monk', 'soldier', 'poisoner', 'imp']);
    const { gameId, seatOf } = game;
    const teller = seatOf('fortuneteller');
    const choose = async (...ids: string[]) => {
      const prompt = (await openPrompt(db, teller))!;
      await submitPrompt(db, teller, { promptId: prompt.promptId, targetSeatIds: ids });
    };
    await openNight(db, gameId);
    await choose(teller.id, seatOf('imp').id);
    await sendInfo(db, gameId, teller.id, { draft: { type: 'number', number: 1 } });
    await reopenPrompt(db, gameId, teller.id, 'dusk');
    expect((await sentInfoFor(db, gameId, 'N1')).get(teller.id)).toBeUndefined();
    await choose(seatOf('chef').id, seatOf('monk').id);
    await dawn(db, gameId);
    expect(await revealNext(db, teller)).toMatchObject({ kind: 'info', text: expect.stringMatching(/^No/) });
  });

  it('keeps the saved reading when the chosen Minion becomes the Imp that night, and says it is no longer true', async () => {
    const game = await startedGame(db, ['fortuneteller', 'chef', 'empath', 'monk', 'soldier', 'poisoner', 'imp']);
    const { gameId, seatOf } = game;
    await openNight(db, gameId);
    await dawn(db, gameId);
    const teller = seatOf('fortuneteller');
    await revealNext(db, teller);
    await openNight(db, gameId);
    const prompt = (await openPrompt(db, teller))!;
    await submitPrompt(db, teller, { promptId: prompt.promptId, targetSeatIds: [seatOf('chef').id, seatOf('poisoner').id] });
    await sendInfo(db, gameId, teller.id, { draft: { type: 'number', number: 0 } });
    const imp = seatOf('imp');
    const attack = (await openPrompt(db, imp))!;
    await submitPrompt(db, imp, { promptId: attack.promptId, targetSeatIds: [imp.id] });
    await confirmKill(db, gameId, { outcome: 'kill_succeeded', diedSeatId: imp.id, newImpSeatId: seatOf('poisoner').id });
    const row = (await nightView(db, gameId)).rows.find(r => r.kind === 'character' && r.seatId === teller.id);
    expect(row).toMatchObject({ info: { outdated: true, trueText: expect.stringMatching(/^Yes/) }, review: { done: false } });
    await dawn(db, gameId);
    expect(await revealNext(db, teller)).toMatchObject({ kind: 'info', text: expect.stringMatching(/^No/) });
  });
});

describe('Undertaker readings', () => {
  it.each([true, false])('checks whether the execution actually killed the nominee (already dead: %s)', async alreadyDead => {
    const game = await startedGame(db, TEN.map(role => role === 'mayor' ? 'undertaker' : role));
    const undertaker = game.seatOf('undertaker');
    const monk = game.seatOf('monk');
    await openNight(db, game.gameId);
    await dawn(db, game.gameId);
    await revealNext(db, undertaker);
    if (alreadyDead) await markDeath(db, game.gameId, monk.id);
    const { nominationId } = await addNomination(db, game.gameId, game.seatOf('chef').id, monk.id);
    await setVotes(db, game.gameId, nominationId, { count: 6 });
    await execute(db, game.gameId, nominationId, { scarletWomanTakesOver: false });
    await openNight(db, game.gameId);
    const { rows } = await nightView(db, game.gameId);
    expect(rows.some(row => row.kind === 'character' && row.seatId === undertaker.id)).toBe(!alreadyDead);
    const info = await loadInfoContext(db, game.gameId, 'N2', undertaker.id);
    expect(info.executedSeatId).toBe(alreadyDead ? null : monk.id);
    await dawn(db, game.gameId);
    const card = await revealNext(db, undertaker);
    if (alreadyDead) expect(card).toMatchObject({ kind: 'nothing' });
    else expect(card).toEqual({ kind: 'info', text: 'The player executed today was the Monk.' });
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
  it('allows a false grimoire only while the Spy is poisoned, privately and without changing the real roles', async () => {
    const { gameId, seatOf } = await startedGame(db, ['monk', 'empath', 'chef', 'washerwoman', 'soldier', 'mayor', 'virgin', 'spy', 'poisoner', 'imp']);
    await openNight(db, gameId);
    const spy = seatOf('spy');
    const draft = infoDraft({
      type: 'grimoire', playerSeatIds: [seatOf('chef').id, seatOf('empath').id], characterIds: ['empath', 'chef'],
    });
    await expect(sendInfo(db, gameId, spy.id, { draft })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const poisoner = seatOf('poisoner');
    const prompt = (await openPrompt(db, poisoner))!;
    await submitPrompt(db, poisoner, { promptId: prompt.promptId, targetSeatIds: [spy.id] });
    await sendInfo(db, gameId, spy.id, { draft });
    const row = (await nightView(db, gameId)).rows.find(r => r.kind === 'character' && r.actingAs === 'spy');
    expect(row).toMatchObject({ worked: false, info: { sent: { draft, truth: 'false' } } });
    await dawn(db, gameId);
    const card = await revealNext(db, spy);
    expect(card).toMatchObject({ kind: 'info', grimoire: true });
    expect(card && 'text' in card && card.text).toContain('3. P3: Empath');
    expect(card && 'text' in card && card.text).toContain('2. P2: Chef');
    expect(card && 'text' in card && card.text).not.toContain('Spy · poisoned');
    expect((await stView(db, gameId)).seats[2].currentCharacterId).toBe('chef');
    expect(await revealNext(db, seatOf('chef'))).toMatchObject({ kind: 'info', text: expect.stringContaining('pair') });
  });

  it('restores the real grimoire if the Poisoner dies before the Spy wakes', async () => {
    const { gameId, seatOf, seats } = await startedGame(db, ['monk', 'empath', 'chef', 'washerwoman', 'soldier', 'mayor', 'virgin', 'spy', 'poisoner', 'imp']);
    await openNight(db, gameId);
    await dawn(db, gameId);
    for (const seat of seats) await revealNext(db, seat);
    await openNight(db, gameId);
    const spy = seatOf('spy');
    const poisoner = seatOf('poisoner');
    const p = (await openPrompt(db, poisoner))!;
    await submitPrompt(db, poisoner, { promptId: p.promptId, targetSeatIds: [spy.id] });
    await sendInfo(db, gameId, spy.id, { draft: infoDraft({
      type: 'grimoire', playerSeatIds: [seatOf('imp').id], characterIds: ['chef'],
    }) });
    const imp = seatOf('imp');
    const attack = (await openPrompt(db, imp))!;
    await submitPrompt(db, imp, { promptId: attack.promptId, targetSeatIds: [poisoner.id] });
    await confirmKill(db, gameId, { outcome: 'kill_succeeded', diedSeatId: poisoner.id, newImpSeatId: null });
    await dawn(db, gameId);
    const card = await revealNext(db, spy);
    expect(card && 'text' in card && card.text).toContain('10. P10: Imp');
    expect(card && 'text' in card && card.text).toContain('9. P9: Poisoner · dead');
  });

  it('gives only the Spy the final grimoire, including a late Poisoner choice', async () => {
    const spyGame = await startedGame(db, ['monk', 'empath', 'chef', 'washerwoman', 'soldier', 'mayor', 'virgin', 'spy', 'poisoner', 'imp']);
    const { gameId, seatOf } = spyGame;
    await openNight(db, gameId);
    await sendInfo(db, gameId, seatOf('spy').id, { draft: { type: 'grimoire' } });
    const poisoner = seatOf('poisoner');
    const prompt = (await openPrompt(db, poisoner))!;
    await submitPrompt(db, poisoner, { promptId: prompt.promptId, targetSeatIds: [seatOf('chef').id] });
    await dawn(db, gameId);
    const card = await revealNext(db, seatOf('spy'));
    expect(card).toMatchObject({ kind: 'info', grimoire: true });
    expect(card && 'text' in card && card.text).toContain('3. P3: Chef · poisoned');
    expect(card && 'text' in card && card.text).toContain('10. P10: Imp');
    expect(await revealNext(db, seatOf('spy'))).toBeNull();
    expect(await revealNext(db, seatOf('chef'))).toMatchObject({ kind: 'info' });
    expect(JSON.stringify(await phoneView(db, seatOf('chef')))).not.toContain('evil');
  });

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
      expect((await nightView(db, k.gameId)).canDawn).toBe(true);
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
  // Night 1 cast: 12 players, 6 Townsfolk, 3 Outsiders (the Godfather adds one), 2 Minions, the Demon. Evil: the Godfather (4), the Devil's Advocate (7), the Pukka (8).
  const FIRST = ['grandmother', 'chambermaid', 'sailor', 'godfather', 'lunatic', 'goon', 'devilsadvocate', 'pukka', 'innkeeper', 'tealady', 'pacifist', 'moonchild'];
  // Night 2 cast: 10 players. The Mastermind has nothing to do at night; the Po is the Demon.
  const WITH_ASSASSIN = ['sailor', 'innkeeper', 'chambermaid', 'grandmother', 'mastermind', 'po', 'assassin', 'tealady', 'pacifist', 'fool'];
  const WITH_TINKER = ['sailor', 'innkeeper', 'chambermaid', 'grandmother', 'tinker', 'goon', 'mastermind', 'devilsadvocate', 'tealady', 'pacifist', 'fool', 'po'];
  const SECOND = ['sailor', 'innkeeper', 'chambermaid', 'grandmother', 'mastermind', 'po', 'devilsadvocate', 'tealady', 'pacifist', 'fool'];
  const id = (c: string) => g.seatOf(c).id;
  const effectRows = async () =>
    (await db.query<{ phase: string; player_id: string; effect: string; ends_phase: string | null; source_player_id: string | null; source_character_id: string | null; step_action_id: string | null }>(
      `select phase, player_id, effect::text as effect, ends_phase, source_player_id, source_character_id, step_action_id
       from status_effects where game_id = $1 and effect = 'grandchild'`, [g.gameId])).rows;
  const nightTwo = async (cast: string[] = SECOND) => {
    g = await startedGame(db, cast, { scriptId: BMR });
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

    it('refuses to mark a late Traveller as the Grandmother’s grandchild', async () => {
      const traveller = await addTraveller(db, g.gameId, { playerName: 'Late Traveller', alignment: 'good' });
      await expect(sendInfo(db, g.gameId, id('grandmother'), {
        draft: { type: 'character', characterId: 'sailor', playerSeatId: traveller.seatId },
      })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      expect(await effectRows()).toEqual([]);
      const draft = await suggested();
      await sendInfo(db, g.gameId, id('grandmother'), { draft });
      expect((await effectRows())[0].player_id).not.toBe(traveller.playerId);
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

  describe('the revived Grandmother', () => {
    const cast = ['grandmother', 'professor', 'chambermaid', 'courtier', 'gossip', 'mastermind', 'shabaloth'];
    const grandmotherRow = async () => (await nightView(db, g.gameId)).rows.find(
      (r): r is NightRowCharacter => r.kind === 'character' && r.seatId === id('grandmother'));
    const draft = () => ({ type: 'character' as const, playerSeatId: id('gossip'), characterId: 'gossip' });

    beforeEach(async () => {
      g = await startedGame(db, cast, { scriptId: BMR });
      await openNight(db, g.gameId);
      await sendInfo(db, g.gameId, id('grandmother'), {
        draft: { type: 'character', playerSeatId: id('courtier'), characterId: 'courtier' },
      });
      await dawn(db, g.gameId);
      for (const seat of g.seats) await revealNext(db, seat);
      await markDeath(db, g.gameId, id('grandmother'));
      await openNight(db, g.gameId);
    });

    async function confirm(who: string) {
      const row = (await nightView(db, g.gameId)).rows.find(
        (r): r is NightRowCharacter => r.kind === 'character' && r.seatId === id(who));
      await confirmStep(db, g.gameId, { seatId: id(who), result: row!.step!.prefill });
    }

    async function revive() {
      await choose('professor', 'grandmother');
      await confirm('professor');
    }

    it('offers a private fresh reading after the Professor revives her and replaces the old grandchild', async () => {
      await choose('shabaloth', 'courtier', 'mastermind');
      await confirm('shabaloth');
      await revive();
      expect(await grandmotherRow()).toMatchObject({ step: null, info: { kind: 'grandmother', suggestion: { type: 'character' } } });

      await sendInfo(db, g.gameId, id('grandmother'), { draft: draft() });
      await confirm('professor');
      expect(await revealNext(db, g.seatOf('grandmother'))).toBeNull();
      await dawn(db, g.gameId);
      expect(await revealNext(db, g.seatOf('grandmother'))).toEqual({ kind: 'info', text: 'Your grandchild is P5, the Gossip.' });
      expect(await revealNext(db, g.seatOf('professor'))).toMatchObject({ kind: 'nothing' });
      expect((await loadActiveEffects(db, g.gameId, 'D2')).filter(e => e.effect === 'grandchild').map(e => e.seatId))
        .toEqual([id('gossip')]);
    });

    it('offers a dawn fallback and counts the renewed reading for the Chambermaid', async () => {
      await revive();
      expect((await chambermaidSays()).woke).toEqual(expect.arrayContaining([id('grandmother'), id('professor')]));
      await dawn(db, g.gameId);
      expect(await revealNext(db, g.seatOf('grandmother'))).toMatchObject({
        kind: 'info', text: expect.stringMatching(/^Your grandchild is P\d+, the /),
      });
    });

    it('removes the fresh reading and its mark when the Professor revival is undone', async () => {
      await revive();
      await sendInfo(db, g.gameId, id('grandmother'), { draft: draft() });
      await undoGenericStep(db, g.gameId, id('professor'));

      expect((await sentInfoFor(db, g.gameId, 'N2')).has(id('grandmother'))).toBe(false);
      expect((await effectRows()).map(e => e.player_id)).toEqual([g.seatOf('courtier').playerId]);
      expect((await errOf(sendInfo(db, g.gameId, id('grandmother'), { draft: draft() })))?.code).toBe('INVALID_STATE');
      await dawn(db, g.gameId);
      expect(await revealNext(db, g.seatOf('grandmother'))).toMatchObject({ kind: 'nothing' });
    });

    it('does not apply the new grandchild mark to a death before the revival', async () => {
      await choose('shabaloth', 'courtier', 'mastermind');
      await confirm('shabaloth');
      await revive();
      await sendInfo(db, g.gameId, id('grandmother'), {
        draft: { type: 'character', playerSeatId: id('courtier'), characterId: 'courtier' },
      });
      expect(await grandmotherRow()).toMatchObject({ step: null });
    });

    it('applies the fresh grandchild mark before the Shabaloth attacks after a regurgitation', async () => {
      await choose('shabaloth', 'grandmother', 'courtier');
      await confirm('shabaloth');
      await dawn(db, g.gameId);
      await openNight(db, g.gameId);
      await choose('shabaloth', 'gossip', 'mastermind');
      const shabaloth = (await nightView(db, g.gameId)).rows.find(
        (r): r is NightRowCharacter => r.kind === 'character' && r.seatId === id('shabaloth'));
      await confirmStep(db, g.gameId, {
        seatId: id('shabaloth'), result: shabaloth!.step!.revivalPreviews![id('grandmother')].result,
      });

      await sendInfo(db, g.gameId, id('grandmother'), { draft: draft() });
      expect(await grandmotherRow()).toMatchObject({
        step: { prefill: { deaths: [{ seatId: id('grandmother'), cause: 'ability' }] } },
      });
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
      expect(draft).toEqual({ type: 'characters', characterIds: ['lunatic', 'goon', 'moonchild'] });
      await sendInfo(db, g.gameId, id('godfather'), { draft });
      const [row] = (await rows()).filter(r => r.player_id === g.seatOf('godfather').playerId);
      expect(row).toMatchObject({ info_type: 'characters', info_text: 'The Outsiders in play: Lunatic, Goon, Moonchild.', info_is_true: 'true' });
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
      expect(await revealNext(db, g.seatOf('godfather'))).toEqual({ kind: 'info', text: 'The Outsiders in play: Lunatic, Goon, Moonchild.' });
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

    it("the Lunatic's minions shown and bluffs shown are saved whole at Start; the real Demon info and the Demon's players row have their own", async () => {
      const draftOf = (seats: { id: string }[]) => ({ type: 'demon_info' as const, minionSeatIds: [seats[2].id, seats[5].id], bluffIds: ['monk', 'mayor', 'soldier'] });
      const own = await startedGame(db, FIRST, { scriptId: BMR, fakeDemonInfo: seats => ({ [seats[4].id]: draftOf(seats) }) });
      const cols = async (infoType: string, who: string) =>
        (await db.query(`select shown_player_ids, shown_character_ids, shown_character_id from info_given where game_id = $1 and player_id = $2 and info_type = $3`,
          [own.gameId, own.seatOf(who).playerId, infoType])).rows;
      expect(await cols('demon_info', 'lunatic')).toEqual([{
        shown_player_ids: [own.seatOf('sailor').playerId, own.seatOf('goon').playerId], shown_character_ids: ['monk', 'mayor', 'soldier'], shown_character_id: null,
      }]);
      // The real Demon's info and "Your Lunatic is" are rows too: the first has no lists, the second its player.
      expect(await cols('demon_info', 'pukka')).toEqual([{ shown_player_ids: null, shown_character_ids: null, shown_character_id: null }]);
      expect(await cols('players', 'pukka')).toEqual([{ shown_player_ids: [own.seatOf('lunatic').playerId], shown_character_ids: null, shown_character_id: 'lunatic' }]);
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
    const lunaticRows = async (gameId = g.gameId, who = g.seatOf('lunatic')) =>
      (await db.query<{ info_type: string; info_text: string; info_is_true: string; released_at: string | null; step_action_id: string | null }>(
        `select info_type::text as info_type, info_text, info_is_true::text as info_is_true, released_at::text as released_at, step_action_id from info_given
         where game_id = $1 and player_id = $2 and info_type = 'demon_info'`, [gameId, who.playerId])).rows;
    const shape = (card: unknown) => Object.keys(card as object).sort().join(',');
    const firstLine = (card: unknown) => (card as { teamInfo: string }).teamInfo.split('\n\n')[0].replace(/P\d+/g, 'P#').replace(/[A-Z][a-z]+(, [A-Z][a-z]+)*\.$/, 'Names.');

    it('names as many players as there are real Minions, in seat order, none of them a Minion or the Lunatic', async () => {
      const d = suggestInfo('lunatic', await loadInfoContext(db, g.gameId, 'N1', id('lunatic')))!;
      if (d.type !== 'demon_info') throw new Error('expected demon info');
      expect(d.minionSeatIds).toHaveLength(2);
      for (const s of d.minionSeatIds!) expect([id('godfather'), id('devilsadvocate'), id('lunatic')]).not.toContain(s);
      const numbers = d.minionSeatIds!.map(s => g.seats.find(x => x.id === s)!.seatNumber);
      expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
      expect(d.bluffIds).toHaveLength(3);
    });

    it('is written at Start, released, the same way as the real Demon info', async () => {
      const [row, ...more] = await lunaticRows();
      expect(more).toEqual([]);
      expect(row).toMatchObject({ info_type: 'demon_info', info_is_true: 'n_a', step_action_id: null });
      expect(row.released_at).not.toBeNull();
      expect(row.info_text).toMatch(/^Your Minions: P\d+, P\d+\. Three characters not in play: /);
      expect((await demonRows()).find(r => r.info_type === 'demon_info')!.released_at).toBe(row.released_at);
    });

    it('is not sent, changed or suggested at night any more', async () => {
      expect((await errOf(sendInfo(db, g.gameId, id('lunatic'), { draft: { type: 'demon_info', minionSeatIds: [id('sailor'), id('goon')], bluffIds: ['monk', 'mayor', 'soldier'] } })))?.code).toBe('INVALID_STATE');
      await dawn(db, g.gameId);
      expect(await lunaticRows()).toHaveLength(1);
    });

    it("uses the Storyteller's draft given at Start, checked like any draft", async () => {
      const draftOf = (seats: { id: string }[], minions = [2, 1]) => ({ type: 'demon_info' as const, minionSeatIds: minions.map(i => seats[i].id), bluffIds: ['monk', 'mayor', 'soldier'] });
      const own = await startedGame(db, FIRST, { scriptId: BMR, fakeDemonInfo: seats => ({ [seats[4].id]: draftOf(seats) }) });
      expect((await lunaticRows(own.gameId, own.seatOf('lunatic')))[0].info_text).toBe('Your Minions: P2, P3. Three characters not in play: Monk, Mayor, Soldier.');
      expect((await errOf(startedGame(db, FIRST, { scriptId: BMR, fakeDemonInfo: seats => ({ [seats[4].id]: draftOf(seats, [2]) }) })))?.code).toBe('BAD_REQUEST');
      // A seat that is told no Demon info cannot be given a draft.
      expect((await errOf(startedGame(db, FIRST, { scriptId: BMR, fakeDemonInfo: seats => ({ [seats[0].id]: draftOf(seats) }) })))?.code).toBe('BAD_REQUEST');
    });

    it('looks the same on the phone as the real Demon info: at Start, on a reminder, and at dawn', async () => {
      const fresh = await startedGame(db, FIRST, { scriptId: BMR, revealRoles: false });
      const [pukka, lunatic] = [fresh.seatOf('pukka'), fresh.seatOf('lunatic')];
      const start = [await revealNext(db, pukka), await revealNext(db, lunatic)];
      expect(start.map(c => c!.kind)).toEqual(['role', 'role']);
      expect(shape(start[0])).toBe(shape(start[1]));
      expect(firstLine(start[0])).toBe(firstLine(start[1]));
      await resendRole(db, fresh.gameId, pukka.id);
      await resendRole(db, fresh.gameId, lunatic.id);
      const again = [await revealNext(db, pukka), await revealNext(db, lunatic)];
      expect(again.map(c => c!.kind)).toEqual(['role_reminder', 'role_reminder']);
      expect(shape(again[0])).toBe(shape(again[1]));
      expect(firstLine(again[0])).toBe(firstLine(again[1]));
      await openNight(db, fresh.gameId);
      await dawn(db, fresh.gameId);
      const morning = [await revealNext(db, pukka), await revealNext(db, lunatic)];
      expect(morning[0]!.kind).toBe(morning[1]!.kind);
      expect(shape(morning[0])).toBe(shape(morning[1]));
    });

    it("the Lunatic's row on the night screen shows what they were told, with no draft to send", async () => {
      const row = (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.characterId === 'lunatic')!;
      expect(row.info).toMatchObject({ kind: 'lunatic', suggestion: null, sent: { infoType: 'demon_info', released: true, truth: 'n_a' } });
      expect(row.info!.sent!.text).toMatch(/^Your Minions: /);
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
      await sendTeamInfo(db, g.gameId, 'demon_info');
      const mine = await demonRows();
      expect(mine.map(r => [r.info_type, r.info_text.slice(0, 16)])).toEqual([['demon_info', 'Your Minions: P4'], ['players', 'Your Lunatic is ']]);
      expect(mine.every(r => r.released_at === null)).toBe(true);
      expect((await errOf(sendTeamInfo(db, g.gameId, 'demon_info')))?.code).toBe('INVALID_STATE');
    });

    it('a role reminder never shows team info that is not released yet', async () => {
      await db.query(`delete from info_given where game_id = $1 and info_type in ('demon_info', 'players') and player_id = $2`, [g.gameId, g.seatOf('pukka').playerId]);
      await sendTeamInfo(db, g.gameId, 'demon_info');
      await resendRole(db, g.gameId, id('pukka'));
      const card = await revealNext(db, g.seatOf('pukka'));
      expect(card).toMatchObject({ kind: 'role_reminder' });
      expect(card).not.toHaveProperty('teamInfo');
      expect(await revealNext(db, g.seatOf('pukka'))).toBeNull();
      const { rows: [r] } = await db.query<{ n: number }>(`select count(*)::int as n from info_given where game_id = $1 and player_id = $2 and info_type = 'role_reminder'`, [g.gameId, g.seatOf('pukka').playerId]);
      expect(r.n).toBe(1);
    });

    it('is not given in a game under 7 players, to the Demon either', async () => {
      const six = await startedGame(db, ['lunatic', 'sailor', 'godfather', 'pukka', 'innkeeper', 'goon'], { scriptId: BMR });
      await openNight(db, six.gameId);
      expect(suggestInfo('lunatic', await loadInfoContext(db, six.gameId, 'N1', six.seatOf('lunatic').id))).toBeNull();
      const { rows: told } = await db.query(`select 1 from info_given where game_id = $1 and info_type in ('demon_info', 'players')`, [six.gameId]);
      expect(told).toEqual([]);
    });
  });

  describe('the Chambermaid', () => {
    beforeEach(() => nightTwo());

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

    it("does not count an Assassin who was marked dead after the Demon's step, who never woke", async () => {
      await nightTwo(WITH_ASSASSIN);
      await choose('chambermaid', 'assassin', 'mastermind');
      expect((await chambermaidSays()).draft).toEqual({ type: 'number', number: 1 });
      await markDeath(db, g.gameId, id('assassin'), { demonKill: false, scarletWomanTakesOver: false });
      expect((await chambermaidSays()).draft).toEqual({ type: 'number', number: 0 });
    });

    describe('a step the Storyteller runs alone is not a real prompt', () => {
      const tinker = moduleFor('tinker');
      afterEach(() => { delete tinker.resolve; });
      it('is not counted, though confirming it makes an action row', async () => {
        tinker.resolve = () => resolution('recorded');
        await nightTwo(WITH_TINKER);
        await confirmStep(db, g.gameId, { seatId: id('tinker'), result: (await nightView(db, g.gameId)).rows
          .find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === 'tinker')!.step!.prefill });
        await choose('chambermaid', 'tinker', 'mastermind');
        expect((await chambermaidSays()).draft).toEqual({ type: 'number', number: 0 });
      });
    });

    it('has nothing to suggest before she chooses', async () => {
      expect((await chambermaidSays()).draft).toBeNull();
    });
  });
});
