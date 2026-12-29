import type { Db } from '@/server/db';
import { dawn, openNight } from '@/server/night';
import { sendInfo } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, nightView, understandRow, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { saveRuling } from '@/server/storytellerRulings';
import { stView } from '@/server/stView';
import { createTestDb } from '@/server/testDb';

let db: Db;
let g: StartedGame;
beforeEach(async () => { db = await createTestDb(); });

const id = (role: string) => g.seatOf(role).id;
const rows = async () => (await nightView(db, g.gameId)).rows.filter((r): r is NightRowCharacter => r.kind === 'character');
const row = async (role: string) => (await rows()).find(r => r.seatId === id(role))!;
const waiting = async () => (await rows()).filter(r => r.review && !r.review.done).map(r => r.actingAs).sort();
const choose = async (role: string, ...targets: string[]) => {
  const prompt = (await openPrompt(db, g.seatOf(role)))!;
  await submitPrompt(db, g.seatOf(role), { promptId: prompt.promptId, targetSeatIds: targets.map(id) });
};
const understand = async (role: string) => understandRow(db, g.gameId, { seatId: id(role), key: (await row(role)).review!.key });
const realDawn = () => dawn(db, g.gameId, { requireRead: true });
const alive = async (role: string) => (await stView(db, g.gameId)).seats.find(s => s.id === id(role))!.isAlive;
const nextNight = async () => {
  await dawn(db, g.gameId);
  for (const s of g.seats) while (await revealNext(db, s));
  await openNight(db, g.gameId);
};

describe('what the Storyteller must read before dawn', () => {
  it('a player’s choice waits to be read, and one the server got after the screen loaded still holds dawn', async () => {
    g = await startedGame(db, ['monk', 'empath', 'chef', 'poisoner', 'soldier', 'washerwoman', 'imp']);
    await openNight(db, g.gameId);
    expect(await waiting()).toEqual([]);
    await choose('poisoner', 'soldier');
    expect(await waiting()).toEqual(['poisoner']);
    await expect(realDawn()).rejects.toMatchObject({ code: 'INVALID_STATE', message: expect.stringContaining('Poisoner') });
    await understand('poisoner');
    expect(await waiting()).toEqual([]);
    await realDawn();
  });

  it('a decoy question is not a choice to read', async () => {
    g = await startedGame(db, ['monk', 'empath', 'chef', 'poisoner', 'soldier', 'washerwoman', 'imp']);
    await openNight(db, g.gameId);
    await choose('soldier', 'chef');
    expect(await waiting()).toEqual([]);
  });

  it('a kill can be confirmed, or understood so that nobody dies', async () => {
    g = await startedGame(db, ['monk', 'empath', 'chef', 'poisoner', 'soldier', 'washerwoman', 'imp']);
    await openNight(db, g.gameId);
    await nextNight();
    await choose('imp', 'chef');
    expect(await waiting()).toEqual(['imp']);
    expect((await nightView(db, g.gameId)).canDawn).toBe(true); // shown, but greyed out by the row
    await understand('imp');
    await realDawn();
    expect(await alive('chef')).toBe(true);
  });

  it('confirming the kill is enough by itself', async () => {
    g = await startedGame(db, ['monk', 'empath', 'chef', 'poisoner', 'soldier', 'washerwoman', 'imp']);
    await openNight(db, g.gameId);
    await nextNight();
    await choose('imp', 'chef');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    expect(await waiting()).toEqual([]);
    await realDawn();
    expect(await alive('chef')).toBe(false);
  });

  it('asks again when what was read changes, and refuses a tick for the old version', async () => {
    g = await startedGame(db, ['monk', 'empath', 'chef', 'poisoner', 'soldier', 'washerwoman', 'imp']);
    await openNight(db, g.gameId);
    await nextNight();
    await choose('imp', 'chef');
    const old = (await row('imp')).review!.key;
    await understand('imp');
    await choose('poisoner', 'imp');
    expect(await waiting()).toEqual(['imp', 'poisoner']);
    await expect(understandRow(db, g.gameId, { seatId: id('imp'), key: old })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });
});

describe('info that something affects', () => {
  it('the group’s game: a poisoned Chef beside a Recluse who can count as evil', async () => {
    g = await startedGame(db, ['imp', 'investigator', 'virgin', 'poisoner', 'recluse', 'chef']);
    await openNight(db, g.gameId);
    const before = await row('chef');
    expect(before.affected).toEqual([]);
    expect(before.info).toMatchObject({
      trueText: 'There are 0 pairs of evil players sitting next to each other.',
      registers: [{ seatId: id('recluse'), characterId: 'recluse', asEvil: true, reading: 'There is 1 pair of evil players sitting next to each other.' }],
    });
    expect(await waiting()).toContain('chef');
    await understand('chef');
    await choose('poisoner', 'chef');
    expect((await row('chef')).affected).toEqual([{ kind: 'poisoned', by: 'poisoner', bySeatId: id('poisoner') }]);
    expect(await waiting()).toEqual(['chef', 'investigator', 'poisoner']); // the Investigator: a Recluse can register as a Minion
    for (const n of [5, 1]) {
      await sendInfo(db, g.gameId, id('chef'), { draft: { type: 'number', number: n } });
      expect((await row('chef')).info!.sent!.draft).toEqual({ type: 'number', number: n });
    }
    for (const role of ['chef', 'investigator', 'poisoner']) await understand(role);
    await realDawn();
    expect(await revealNext(db, g.seatOf('chef'))).toMatchObject({ text: 'There is 1 pair of evil players sitting next to each other.' });
  });

  it('a healthy Chef with nothing unusual needs no reading, nor one whose Recluse changes nothing', async () => {
    g = await startedGame(db, ['imp', 'recluse', 'chef', 'virgin', 'poisoner', 'soldier', 'mayor', 'monk']);
    await openNight(db, g.gameId);
    expect((await row('chef')).info!.registers).toHaveLength(1); // beside the Imp
    g = await startedGame(db, ['imp', 'virgin', 'recluse', 'chef', 'soldier', 'poisoner', 'mayor', 'monk']);
    await openNight(db, g.gameId);
    expect((await row('chef')).info!.registers).toEqual([]);
    expect(await waiting()).toEqual([]);
  });

  it('the Drunk’s info is marked as the Drunk’s', async () => {
    g = await startedGame(db, ['washerwoman', 'monk', 'soldier', 'mayor', 'virgin', 'drunk', 'poisoner', 'imp'], { drunkShown: 'chef' });
    await openNight(db, g.gameId);
    expect((await row('drunk')).affected).toEqual([{ kind: 'drunk', by: 'drunk', bySeatId: id('drunk') }]);
    expect(await waiting()).toEqual(['chef']);
  });

  it('a saved answer that stops being true is kept, and must be read', async () => {
    g = await startedGame(db, ['monk', 'empath', 'chef', 'poisoner', 'soldier', 'washerwoman', 'imp']);
    await openNight(db, g.gameId);
    await nextNight();
    await sendInfo(db, g.gameId, id('empath'), { draft: { type: 'number', number: 0 } });
    expect(await waiting()).toEqual([]);
    await choose('imp', 'chef');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    expect((await row('empath')).info).toMatchObject({ outdated: true, trueText: '1 of your living neighbours is evil.' });
    expect(await waiting()).toEqual(['empath']);
    await understand('empath');
    await realDawn();
    expect(await revealNext(db, g.seatOf('empath'))).toMatchObject({ text: '0 of your living neighbours are evil.' });
  });
});

describe('Sects & Violets', () => {
  const vortox = () => startedGame(db, ['clockmaker', 'oracle', 'sage', 'mutant', 'witch', 'vortox'], { scriptId: 'sects-and-violets' });

  it('a Vortox marks every Townsfolk’s info as false, and the grimoire says so', async () => {
    g = await vortox();
    await openNight(db, g.gameId);
    const mark = { kind: 'false_info', by: 'vortox', bySeatId: id('vortox') };
    expect((await row('clockmaker')).affected).toEqual([mark]);
    expect(await waiting()).toEqual(['clockmaker']);
    const { conditions } = (await stView(db, g.gameId)).night!;
    expect(conditions).toEqual({ [id('clockmaker')]: [mark], [id('oracle')]: [mark], [id('sage')]: [mark] });
    await understand('clockmaker');
    await realDawn();
    expect((await stView(db, g.gameId)).day!.conditions).toEqual(conditions);
  });

  it('a dead Vortox no longer does', async () => {
    g = await vortox();
    await openNight(db, g.gameId);
    await saveRuling(db, g.gameId, { kind: 'death', cause: 'other', seatId: id('vortox') });
    expect((await stView(db, g.gameId)).night!.conditions).toEqual({});
  });

  it('a Demon’s kill recorded by hand is enough, and otherwise it must be understood', async () => {
    g = await vortox();
    await openNight(db, g.gameId);
    await nextNight();
    expect(await waiting()).toEqual(['oracle']); // a living Sage learns nothing
    await choose('vortox', 'mutant');
    expect(await waiting()).toContain('vortox');
    await saveRuling(db, g.gameId, { kind: 'death', cause: 'demon_kill', seatId: id('mutant'), sourceSeatId: id('vortox') });
    expect(await waiting()).not.toContain('vortox');
  });

  it('a killed Sage waits to be read: the Storyteller has to send two names', async () => {
    g = await startedGame(db, ['clockmaker', 'sage', 'mutant', 'klutz', 'witch', 'fanggu'], { scriptId: 'sects-and-violets' });
    await openNight(db, g.gameId);
    await nextNight();
    expect(await waiting()).toEqual([]);
    await saveRuling(db, g.gameId, { kind: 'death', cause: 'demon_kill', seatId: id('sage'), sourceSeatId: id('fanggu') });
    expect(await waiting()).toEqual(['sage']);
    await understand('sage');
    expect(await waiting()).toEqual([]);
  });
});
