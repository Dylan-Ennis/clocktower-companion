import type { StepResult } from '@/lib/characters/abilities/types';
import type { Db } from '@/server/db';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { confirmStep, undoGenericStep } from '@/server/steps';
import { saveRuling } from '@/server/storytellerRulings';
import { stView } from '@/server/stView';
import { createTestDb } from '@/server/testDb';

// The group's game of 26 December 2026: neither twin was told, and the Fang Gu's attacks on the Barber never jumped.
const cast = ['philosopher', 'eviltwin', 'flowergirl', 'mutant', 'barber', 'fanggu'];
let db: Db;
let game: StartedGame;

beforeEach(async () => { db = await createTestDb(); });

async function play(roles = cast) {
  game = await startedGame(db, roles, { scriptId: 'sects-and-violets' });
  await openNight(db, game.gameId);
}

const idOf = (role: string) => game.seatOf(role).id;
const nameOf = (role: string) => `P${game.seatOf(role).seatNumber}`;

async function choose(role: string, targets: string[], characterId?: string) {
  const seat = game.seatOf(role);
  const prompt = await openPrompt(db, seat);
  if (!prompt) throw new Error('Missing prompt for ' + role);
  await submitPrompt(db, seat, { promptId: prompt.promptId, targetSeatIds: targets.map(idOf), characterId });
}

async function row(role: string, actingAs = role): Promise<NightRowCharacter | undefined> {
  const night = await nightView(db, game.gameId);
  return night.rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.seatId === idOf(role) && r.actingAs === actingAs);
}

/** The Storyteller's result for the Evil Twin's step, with this player as the good twin. */
async function twinResult(good: string, evil = 'eviltwin'): Promise<StepResult> {
  const { prefill, choices } = (await row(evil, 'eviltwin'))!.step!;
  const pick = choices.find(c => c.kind === 'pick_twin');
  const twin = pick?.kind === 'pick_twin' ? pick.twins.find(t => t.seatId === idOf(good)) : undefined;
  if (!twin) throw new Error(good + ' cannot be the good twin');
  return { ...prefill, infoFor: twin.infoFor };
}

const pairTwins = async (good = 'philosopher') => confirmStep(db, game.gameId, { seatId: idOf('eviltwin'), result: await twinResult(good) });

async function confirm(role: string, actingAs: string) {
  const r = (await row(role, actingAs))!;
  await confirmStep(db, game.gameId, { seatId: idOf(role), result: r.step!.prefill, repeat: r.repeat, afterSwap: r.afterSwap });
}

async function cards(role: string) {
  const seen = [];
  for (let card = await revealNext(db, game.seatOf(role)); card; card = await revealNext(db, game.seatOf(role))) seen.push(card);
  return seen;
}
const textOf = async (role: string) => JSON.stringify(await cards(role));

async function toNextNight() {
  await dawn(db, game.gameId);
  for (const role of cast) if (game.seats.length === cast.length) await cards(role);
  await openNight(db, game.gameId);
}

async function seat(role: string) {
  return (await stView(db, game.gameId)).seats.find(s => s.id === idOf(role))!;
}

/** Night 2 with the twins paired on night 1 and the Philosopher's ability kept. */
async function nightTwo() {
  await play();
  await choose('philosopher', []);
  await pairTwins();
  await toNextNight();
  await choose('philosopher', []);
}

describe('Evil Twin', () => {
  it('tells both twins who the other is and their role, and nobody else', async () => {
    await play();
    await choose('philosopher', []);
    await pairTwins();
    expect(await cards('eviltwin')).toEqual([]); // not before dawn
    await dawn(db, game.gameId);
    const evil = await textOf('eviltwin');
    expect(evil).toContain(`Your good twin is ${nameOf('philosopher')}, the Philosopher.`);
    expect(evil).not.toContain('Nothing new');
    const good = await textOf('philosopher');
    expect(good).toContain(`${nameOf('eviltwin')} is the Evil Twin. You are the good twin.`);
    expect(good).not.toContain('Nothing new');
    for (const other of ['flowergirl', 'mutant', 'barber', 'fanggu']) expect(await textOf(other)).not.toMatch(/twin/i);
  });

  it('offers only living players on the other side', async () => {
    await play();
    const choice = (await row('eviltwin'))!.step!.choices[0];
    expect(choice.kind === 'pick_twin' && choice.twins.map(t => t.seatId)).toEqual(['philosopher', 'flowergirl', 'mutant', 'barber'].map(idOf));
  });

  it('holds dawn until the good twin is picked, and refuses a result with nobody picked', async () => {
    await play();
    await choose('philosopher', []);
    await expect(dawn(db, game.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE', message: expect.stringContaining('Evil Twin') });
    const { prefill } = (await row('eviltwin'))!.step!;
    await expect(confirmStep(db, game.gameId, { seatId: idOf('eviltwin'), result: prefill })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('says dawn is waiting for the pick, until it is made and again when it is undone', async () => {
    await play();
    await choose('philosopher', []);
    const waitsFor = async () => { const { review } = (await row('eviltwin'))!; return review && !review.done ? review.mustConfirm : undefined; };
    expect(await waitsFor()).toBe(true);
    await pairTwins();
    expect(await waitsFor()).toBeUndefined();
    await undoGenericStep(db, game.gameId, idOf('eviltwin'));
    expect(await waitsFor()).toBe(true);
  });

  it('marks the good twin in the grimoire from the pick on, and keeps the mark when the Evil Twin dies', async () => {
    await play();
    await choose('philosopher', []);
    const marks = async () => (await stView(db, game.gameId)).seats.flatMap(s => (s.goodTwin?.current ? [[s.id, s.goodTwin.withSeatId]] : []));
    expect(await marks()).toEqual([]);
    await pairTwins('mutant');
    await undoGenericStep(db, game.gameId, idOf('eviltwin'));
    expect(await marks()).toEqual([]);
    await pairTwins();
    const pair = [[idOf('philosopher'), idOf('eviltwin')]];
    expect(await marks()).toEqual(pair);
    await dawn(db, game.gameId);
    expect(await marks()).toEqual(pair);
    await saveRuling(db, game.gameId, { kind: 'death', cause: 'other', seatId: idOf('eviltwin') });
    expect(await seat('eviltwin')).toMatchObject({ isAlive: false });
    expect(await marks()).toEqual(pair);
  });

  it('lets the Storyteller change the pick before dawn, and only the new pair is told', async () => {
    await play();
    await choose('philosopher', []);
    await pairTwins();
    await undoGenericStep(db, game.gameId, idOf('eviltwin'));
    await pairTwins('mutant');
    await dawn(db, game.gameId);
    expect(await textOf('philosopher')).not.toMatch(/twin/i);
    expect(await textOf('mutant')).toContain('You are the good twin.');
    expect(await textOf('eviltwin')).toContain('the Mutant');
  });

  it('asks only on the first night', async () => {
    await nightTwo();
    expect(await row('eviltwin')).toBeUndefined();
  });

  describe('when the Pit-Hag makes a new Evil Twin', () => {
    const ten = ['clockmaker', 'savant', 'artist', 'oracle', 'seamstress', 'flowergirl', 'mutant', 'eviltwin', 'pithag', 'fanggu'];
    /** Night 1: the Evil Twin is paired with the Clockmaker. By day they become the Witch. Night 2: the Savant becomes the Evil Twin. */
    async function newEvilTwin(alignment: 'good' | 'evil') {
      await play(ten);
      await pairTwins('clockmaker');
      await dawn(db, game.gameId);
      for (const s of ten) await cards(s);
      await saveRuling(db, game.gameId, { kind: 'roles', changes: [{ seatId: idOf('eviltwin'), characterId: 'witch', alignment: 'evil' }] });
      await openNight(db, game.gameId);
      await choose('pithag', ['savant'], 'eviltwin');
      await saveRuling(db, game.gameId, { kind: 'roles', changes: [{ seatId: idOf('savant'), characterId: 'eviltwin', alignment }] });
    }
    const pair = async (twin: string) => confirmStep(db, game.gameId, { seatId: idOf('savant'), result: await twinResult(twin, 'savant'), afterSwap: true });
    const marks = async () => Object.fromEntries((await stView(db, game.gameId)).seats.flatMap(s => (s.goodTwin ? [[s.id, s.goodTwin]] : [])));

    it('marks the first good twin as past and the new one as current', async () => {
      await newEvilTwin('evil');
      const first = { withSeatId: idOf('eviltwin'), current: false };
      expect(await marks()).toEqual({ [idOf('clockmaker')]: first });
      await pair('artist');
      expect(await marks()).toEqual({ [idOf('clockmaker')]: first, [idOf('artist')]: { withSeatId: idOf('savant'), current: true } });
    });

    it('treats a good player who becomes the Evil Twin as the good twin', async () => {
      await newEvilTwin('good');
      await pair('pithag');
      expect((await marks())[idOf('savant')]).toEqual({ withSeatId: idOf('pithag'), current: true });
      await saveRuling(db, game.gameId, { kind: 'death', cause: 'other', seatId: idOf('fanggu') });
      await dawn(db, game.gameId);
      expect((await stView(db, game.gameId)).day!.twins)
        .toEqual({ evilSeatId: idOf('pithag'), goodSeatId: idOf('savant'), holderSeatId: idOf('savant'), sameSide: false });
      expect(await textOf('savant')).toContain(`Your twin is ${nameOf('pithag')}, the Pit-Hag. ${nameOf('pithag')} is evil and you are good.`);
      const evil = await textOf('pithag');
      expect(evil).toContain(`Your twin is ${nameOf('savant')}, the Evil Twin. ${nameOf('savant')} is good and you are evil.`);
      expect(evil).not.toContain('You are the good twin');
    });
  });

  it('gives a player the Pit-Hag turns into the Evil Twin their pick, and undo takes it back', async () => {
    await play(['clockmaker', 'artist', 'seamstress', 'mutant', 'savant', 'pithag', 'fanggu']);
    await dawn(db, game.gameId);
    await openNight(db, game.gameId);
    await choose('pithag', ['savant'], 'eviltwin');
    await saveRuling(db, game.gameId, { kind: 'roles', changes: [{ seatId: idOf('savant'), characterId: 'eviltwin', alignment: 'evil' }] });
    const made = (await row('savant', 'eviltwin'))!;
    expect(made.afterSwap).toBe(true);
    const result = await twinResult('artist', 'savant');
    await confirmStep(db, game.gameId, { seatId: made.seatId, result, afterSwap: true });
    expect((await row('savant', 'eviltwin'))!.step!.confirmed!.infoFor).toHaveLength(2);
    await undoGenericStep(db, game.gameId, made.seatId, { afterSwap: true });
    expect((await row('savant', 'eviltwin'))!.step!.confirmed).toBeNull();
  });

  it('shows the pair to the Storyteller by day, and says when they end up on the same side', async () => {
    await play();
    await choose('philosopher', []);
    await pairTwins();
    await dawn(db, game.gameId);
    expect((await stView(db, game.gameId)).day!.twins).toEqual({ evilSeatId: idOf('eviltwin'), goodSeatId: idOf('philosopher'), holderSeatId: idOf('eviltwin'), sameSide: false });
    await saveRuling(db, game.gameId, { kind: 'roles', changes: [{ seatId: idOf('philosopher'), characterId: 'philosopher', alignment: 'evil' }] });
    expect((await stView(db, game.gameId)).day!.twins).toMatchObject({ sameSide: true });
    await saveRuling(db, game.gameId, { kind: 'roles', changes: [{ seatId: idOf('eviltwin'), characterId: 'witch', alignment: 'evil' }] });
    expect((await stView(db, game.gameId)).day!.twins).toBeUndefined();
  });
});

describe('Fang Gu', () => {
  it('replays the group’s game: after the Snake Charmer swap, the attack on the Barber jumps', async () => {
    await play();
    await choose('philosopher', []);
    await pairTwins();
    await toNextNight();
    await choose('fanggu', ['philosopher']);
    await choose('philosopher', [], 'snakecharmer');
    await choose('philosopher', ['fanggu']);
    await cards('philosopher');
    await choose('philosopher', ['barber']);

    const attack = (await row('philosopher', 'fanggu'))!;
    expect(attack.step!.prefill).toMatchObject({
      deaths: [{ seatId: idOf('philosopher') }], roleChanges: [{ seatId: idOf('barber'), toCharacterId: 'fanggu', toAlignment: 'evil' }],
    });
    await expect(dawn(db, game.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE', message: expect.stringContaining('Fang Gu') });
    await confirm('philosopher', 'fanggu');
    await dawn(db, game.gameId);

    expect(await seat('philosopher')).toMatchObject({ isAlive: false, currentCharacterId: 'fanggu', alignment: 'evil' });
    expect(await seat('barber')).toMatchObject({ isAlive: true, currentCharacterId: 'fanggu', alignment: 'evil' });
    expect(await textOf('barber')).toMatch(/You are now the Fang Gu\. You are evil now\./);
    expect(await textOf('philosopher')).not.toContain('You are now the Fang Gu');
    expect((await stView(db, game.gameId)).day!.twins).toMatchObject({ sameSide: true });

    // The new Fang Gu attacks the next night, and the second Outsider simply dies.
    await openNight(db, game.gameId);
    await choose('barber', ['mutant']);
    expect((await row('barber', 'fanggu'))!.step!.prefill).toMatchObject({ deaths: [{ seatId: idOf('mutant') }], roleChanges: [] });
    await confirm('barber', 'fanggu');
    expect(await seat('mutant')).toMatchObject({ isAlive: false, currentCharacterId: 'mutant' });
  });

  it('kills a player who is not an Outsider, and can still jump later', async () => {
    await nightTwo();
    await choose('fanggu', ['flowergirl']);
    expect((await row('fanggu'))!.step!.prefill).toMatchObject({ deaths: [{ seatId: idOf('flowergirl') }], roleChanges: [] });
    await confirm('fanggu', 'fanggu');
    await dawn(db, game.gameId);
    await openNight(db, game.gameId);
    await choose('fanggu', ['mutant']);
    expect((await row('fanggu'))!.step!.prefill).toMatchObject({
      deaths: [{ seatId: idOf('fanggu') }], roleChanges: [{ seatId: idOf('mutant'), toCharacterId: 'fanggu' }],
    });
  });

  it('does nothing while poisoned, and keeps the jump', async () => {
    await nightTwo();
    await choose('fanggu', ['barber']);
    await setPoisonOverride(db, game.gameId, idOf('fanggu'), true);
    expect((await row('fanggu'))!.step!.prefill).toMatchObject({ outcome: 'poisoned_no_effect', deaths: [], roleChanges: [] });
    await dawn(db, game.gameId);
    expect(await seat('barber')).toMatchObject({ isAlive: true, currentCharacterId: 'barber' });
    await openNight(db, game.gameId);
    await choose('fanggu', ['barber']);
    expect((await row('fanggu'))!.step!.prefill.roleChanges).toHaveLength(1);
  });

  it('puts everything back when the jump is undone', async () => {
    await nightTwo();
    await choose('fanggu', ['barber']);
    await confirm('fanggu', 'fanggu');
    await undoGenericStep(db, game.gameId, idOf('fanggu'));
    expect(await seat('fanggu')).toMatchObject({ isAlive: true, currentCharacterId: 'fanggu' });
    expect(await seat('barber')).toMatchObject({ isAlive: true, currentCharacterId: 'barber', alignment: 'good' });
    expect((await row('fanggu'))!.step!.prefill.roleChanges).toHaveLength(1);
  });

  it('lets dawn through when the Storyteller recorded the kill by hand', async () => {
    await nightTwo();
    await choose('fanggu', ['flowergirl']);
    await saveRuling(db, game.gameId, { kind: 'death', cause: 'demon_kill', seatId: idOf('flowergirl'), sourceSeatId: idOf('fanggu') });
    await dawn(db, game.gameId);
    expect(await seat('flowergirl')).toMatchObject({ isAlive: false });
  });
});
