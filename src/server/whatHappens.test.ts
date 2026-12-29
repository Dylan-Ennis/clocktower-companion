import type { Db } from '@/server/db';
import { addNomination } from '@/server/day';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, setPoisonOverride, understandRow, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { confirmStep } from '@/server/steps';
import { saveRuling } from '@/server/storytellerRulings';
import { stView } from '@/server/stView';
import { createTestDb } from '@/server/testDb';

let db: Db;
let g: StartedGame;
beforeEach(async () => { db = await createTestDb(); });

const id = (role: string) => g.seatOf(role).id;
const row = async (role: string) => (await nightView(db, g.gameId)).rows
  .find((r): r is NightRowCharacter => r.kind === 'character' && r.seatId === id(role))!;
/** The lines with each player written as their character at the start. */
const happens = async (role: string) => ((await row(role)).happens ?? [])
  .map(line => g.seats.reduce((text, s) => text.replaceAll(`{${s.id}}`, `<${names.get(s.id)}>`), line));
let names: Map<string, string>;
async function play(roles: string[], scriptId = 'sects-and-violets') {
  g = await startedGame(db, roles, { scriptId });
  names = new Map(roles.map(r => [id(r), r]));
  await openNight(db, g.gameId);
}
async function choose(role: string, targets: string[], characterId?: string) {
  const prompt = (await openPrompt(db, g.seatOf(role)))!;
  await submitPrompt(db, g.seatOf(role), { promptId: prompt.promptId, targetSeatIds: targets.map(id), characterId });
}
async function nextNight(day?: () => Promise<unknown>) {
  await dawn(db, g.gameId);
  for (const s of g.seats) while (await revealNext(db, s));
  await day?.();
  await openNight(db, g.gameId);
}
const confirm = async (role: string) => confirmStep(db, g.gameId, { seatId: id(role), result: (await row(role)).step!.prefill });

describe('Trouble Brewing: what a choice does', () => {
  it('says it for the Poisoner, the Monk and the Butler, and when the ability fails', async () => {
    await play(['monk', 'empath', 'chef', 'virgin', 'soldier', 'butler', 'poisoner', 'imp'], 'trouble-brewing');
    expect(await happens('poisoner')).toEqual([]);
    await choose('poisoner', ['empath']);
    await choose('butler', ['chef']);
    expect(await happens('poisoner')).toEqual(['<empath> is poisoned until dusk tomorrow: their ability does not work.']);
    expect(await happens('butler')).toEqual(['<chef> is the master: tomorrow <butler> may only vote if <chef> votes.']);
    await nextNight();
    await choose('poisoner', ['monk']);
    await choose('monk', ['chef']);
    expect(await happens('monk')).toEqual(['The ability does not work, so nothing happens.']);
    await setPoisonOverride(db, g.gameId, id('monk'), false);
    expect(await happens('monk')).toEqual(['The Demon cannot kill <chef> tonight.']);
  });
});

describe('Sects & Violets: Demons', () => {
  const town = ['clockmaker', 'artist', 'seamstress', 'snakecharmer', 'savant', 'witch'];

  it('a Vortox’s kill is worked out and confirmed, and it warns about the execution', async () => {
    await play([...town, 'vortox']);
    await nextNight();
    await choose('vortox', ['artist']);
    expect((await row('vortox')).step!.prefill).toMatchObject({ outcome: 'kill_succeeded', deaths: [{ seatId: id('artist') }] });
    expect(await happens('vortox')).toEqual(['If nobody is executed tomorrow, evil wins.']);
    await confirm('vortox');
    await dawn(db, g.gameId);
    expect((await stView(db, g.gameId)).seats.find(s => s.id === id('artist'))!.isAlive).toBe(false);
  });

  it('only understood, the kill does not happen', async () => {
    await play([...town, 'vortox']);
    await nextNight();
    await choose('vortox', ['artist']);
    for (;;) {
      const next = (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && !!r.review && !r.review.done);
      if (!next) break;
      await understandRow(db, g.gameId, { seatId: next.seatId, key: next.review!.key });
    }
    await dawn(db, g.gameId, { requireRead: true });
    expect((await stView(db, g.gameId)).seats.every(s => s.isAlive)).toBe(true);
  });

  it('a No Dashii names whom it poisons', async () => {
    await play([...town, 'nodashii']);
    await nextNight();
    expect(await happens('nodashii')).toEqual(['<savant> and <clockmaker> are poisoned for as long as <nodashii> lives.']);
  });

  it('a Vigormortis that kills a Minion: they keep their ability, also once confirmed', async () => {
    await play([...town, 'vigormortis']);
    await nextNight();
    await choose('vigormortis', ['artist']);
    expect(await happens('vigormortis')).toEqual([]);
    await nextNight();
    await choose('vigormortis', ['witch']);
    expect(await happens('vigormortis')).toEqual([
      '<witch> keeps their ability while <vigormortis> lives, and poisons a Townsfolk beside them: <savant> or <clockmaker>. Pick who in the grimoire.']);
    await confirm('vigormortis');
    const witch = (await stView(db, g.gameId)).seats.find(s => s.id === id('witch'))!;
    expect(witch).toMatchObject({ isAlive: false, deathChoice: { targets: [id('savant'), id('clockmaker')] } });
    await nextNight();
    expect(await openPrompt(db, g.seatOf('witch'))).toMatchObject({ title: 'Whom will you curse?' });
  });
});

describe('Sects & Violets: the others', () => {
  it('Witch, Cerenovus, Dreamer, Seamstress, Clockmaker, Philosopher and Snake Charmer', async () => {
    await play(['clockmaker', 'dreamer', 'seamstress', 'philosopher', 'snakecharmer', 'oracle', 'mutant', 'witch', 'cerenovus', 'fanggu']);
    await choose('philosopher', [], 'oracle');
    await choose('snakecharmer', ['mutant']);
    await choose('witch', ['oracle']);
    await choose('cerenovus', ['mutant'], 'artist');
    await choose('dreamer', ['witch']);
    await choose('seamstress', ['oracle', 'witch']);
    expect(await happens('philosopher')).toEqual(['<oracle> is the Oracle, so they are drunk for as long as <philosopher> lives.']);
    expect(await happens('snakecharmer')).toEqual(['<mutant> is not the Demon, so nothing changes.']);
    expect(await happens('witch')).toEqual(['If <oracle> nominates tomorrow, they die.']);
    expect(await happens('cerenovus')).toEqual(['Tomorrow <mutant> must convince everyone that they are the Artist, or you may execute them. Tell them privately.']);
    expect(await happens('dreamer')).toEqual(['<witch> is the Witch. Send two characters: the Witch and any good one.']);
    expect(await happens('seamstress')).toEqual(['<oracle> is good and <witch> is evil. The true answer: not on the same side.']);
    expect(await happens('clockmaker')).toEqual(['The true answer: 1. That is how many seats apart <fanggu> and <cerenovus> are.']);
  });

  it('under a Vortox it says what may not be sent', async () => {
    await play(['clockmaker', 'dreamer', 'seamstress', 'savant', 'artist', 'witch', 'vortox']);
    await choose('dreamer', ['witch']);
    expect(await happens('clockmaker')).toEqual(['The true answer: 1. That is how many seats apart <vortox> and <witch> are.', 'It must be false: send anything except the true answer.']);
    expect(await happens('dreamer')).toEqual(['<witch> is the Witch. It must be false: send a good and an evil character, and neither may be the Witch.']);
  });

  it('Flowergirl, Town Crier, Oracle and Mathematician read the day and the night', async () => {
    await play(['flowergirl', 'towncrier', 'oracle', 'mathematician', 'mutant', 'witch', 'fanggu']);
    await nextNight(async () => {
      await addNomination(db, g.gameId, id('witch'), id('fanggu'));
      await saveRuling(db, g.gameId, { kind: 'execution', seatId: id('witch') });
    });
    expect(await happens('towncrier')).toEqual(['The true answer: yes, a Minion nominated (<witch>).']);
    expect(await happens('flowergirl')).toEqual(['The true answer: no, the Demon did not vote.']);
    expect(await happens('oracle')).toEqual(['The true answer: 1. Dead and evil: <witch>.']);
    expect(await happens('mathematician')).toEqual(['Nobody else is poisoned or drunk now, so the true answer is most likely 0.']);
    await setPoisonOverride(db, g.gameId, id('oracle'), true);
    expect(await happens('mathematician')).toEqual(['Poisoned, drunk or given false info by another character: <oracle>. Count the ones whose ability really went wrong.']);
  });

  it('Pit-Hag, Barber and Sage', async () => {
    await play(['clockmaker', 'sage', 'savant', 'snakecharmer', 'mutant', 'klutz', 'barber', 'pithag', 'fanggu']);
    await nextNight();
    await choose('pithag', ['savant'], 'sage');
    expect(await happens('pithag')).toEqual(['The Sage is already in play, so nothing happens.']);
    await nextNight();
    await choose('pithag', ['savant'], 'vortox');
    expect(await happens('pithag')).toEqual([
      '<savant> becomes the Vortox and stays good. Save it under Storyteller rulings.', 'That makes a new Demon, so you decide who dies tonight.']);
    await saveRuling(db, g.gameId, { kind: 'death', cause: 'demon_kill', seatId: id('sage'), sourceSeatId: id('fanggu') });
    expect(await happens('sage')).toEqual(['The Demon killed <sage>. Send them two names: <fanggu> and any other player.']);
    await saveRuling(db, g.gameId, { kind: 'death', cause: 'other', seatId: id('barber') });
    expect(await happens('barber')).toEqual(['<barber> died, so <fanggu> may swap the characters of two players tonight. Ask them privately, then save it under Storyteller rulings.']);
  });
});
