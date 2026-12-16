import { getCharacter } from '@/lib/characters';
import type { NightSeat, WakeFacts } from '@/lib/rules/nightChecklist';
import { DECOY_PROMPT, duskPromptFor } from '@/lib/rules/prompts';
import { moduleFor } from '../registry';
import type { ActionInput, ActiveEffect, NightState, PromptContext, SeatState } from '../types';

const CAST = ['gambler', 'courtier', 'professor', 'exorcist', 'fool', 'goon', 'lunatic', 'assassin', 'po'];
const SEATS: NightSeat[] = CAST.map(c => ({ seatId: c, characterId: c, drunkShownCharacterId: c === 'lunatic' ? 'pukka' : null, aliveAtDusk: c !== 'fool' }));
const ask = (characterId: string, night: number, o: Partial<PromptContext> & Pick<WakeFacts, 'today'> = {}) =>
  duskPromptFor({ seatId: characterId, characterId, drunkShownCharacterId: null, aliveAtDusk: true }, night, null,
    { seats: SEATS, lastNight: o.lastNight ?? null, lastActed: o.lastActed ?? null, used: o.used ?? false, today: o.today });
const chose = (...targetSeatIds: string[]): PromptContext['lastNight'] =>
  ({ targetSeatIds, characterId: null, choseNobody: targetSeatIds.length === 0 });

describe('what the phone asks', () => {
  it('the Po asks for three players after a night of choosing nobody, and then "nobody" is no answer', () => {
    expect(ask('po', 3, { lastActed: chose() })).toMatchObject({ count: 3, optional: false, title: 'Choose three players to kill', recordAs: 'night_action' });
    expect(ask('po', 3, { lastActed: chose('fool') })).toMatchObject({ count: 1, optional: true });
  });
  it('the Po asks for one player on night 2: the first night was no choice', () => {
    expect(ask('po', 1)).toEqual(DECOY_PROMPT);
    expect(ask('po', 2)).toMatchObject({ count: 1, optional: true });
  });
  it.each(['exorcist', 'devilsadvocate'])('the %s cannot choose last night’s player again', who => {
    expect(ask(who, 3, { lastNight: chose('goon') }).notSeatIds).toEqual(['goon']);
    expect(ask(who, 3, { lastActed: chose('goon') }).notSeatIds).toEqual([]); // the night before last
  });
  it.each(['courtier', 'professor', 'assassin'])('a %s who has used their ability gets the decoy', who => {
    expect(ask(who, 2).recordAs).toBe('night_action');
    expect(ask(who, 2, { used: true })).toEqual(DECOY_PROMPT);
  });
  it('the Godfather chooses nobody on the first night: he only gets info', () => {
    expect(ask('godfather', 1)).toEqual(DECOY_PROMPT);
    expect(ask('godfather', 2)).toEqual(DECOY_PROMPT); // nor after a day no Outsider died
    const today = { deaths: [{ seatId: 'goon', characterId: 'goon', team: 'outsider' as const, cause: 'execution' as const }], dayAbilities: [] };
    expect(ask('godfather', 2, { today }).recordAs).toBe('night_action');
  });
});

const poisoned = (seatId: string): ActiveEffect =>
  ({ seatId, effect: 'poisoned', sourceSeatId: null, sourceCharacterId: null, needsLiveSource: false });
const seats: SeatState[] = SEATS.map((s, i) => ({
  seatId: s.seatId, seatNumber: i + 1, characterId: s.characterId, shownCharacterId: s.drunkShownCharacterId,
  alignment: getCharacter(s.characterId).defaultAlignment, aliveAtDusk: s.aliveAtDusk, alive: s.aliveAtDusk,
}));
const resolve = (who: string, pick: Partial<ActionInput>, o: Partial<NightState> = {}) =>
  moduleFor(who).resolve!({ seatId: who, actingAs: who, targetSeatIds: [], ...pick }, { night: 2, seats, effects: [], seed: 'game:N2', ...o });
const effectsOf = (r: ReturnType<typeof resolve>) => r.effects.map(e => [e.seatId, e.effect, e.endsPhase]);
const NOTHING = { deaths: [], effects: [], revivals: [], infoFor: [], roleChanges: [], choices: [] };
const change = (seatId: string, to: Partial<SeatState>) => seats.map(s => (s.seatId === seatId ? { ...s, ...to } : s));

describe('the Gambler', () => {
  const guess = (target: string, targetCharacterId: string, o: Partial<NightState> = {}) =>
    resolve('gambler', { targetSeatIds: [target], targetCharacterId }, o);

  it('dies for a wrong guess', () => {
    const r = guess('po', 'fool');
    expect(r).toMatchObject({ outcome: 'recorded', abilityWorked: true });
    expect(r.deaths).toEqual([{ seatId: 'gambler', cause: 'ability', sourceCharacterId: 'gambler', sourceSeatId: 'gambler' }]);
  });
  it('lives for a right one, about a dead player or themself too', () => {
    for (const c of ['po', 'fool', 'gambler']) expect(guess(c, c)).toMatchObject({ outcome: 'recorded', abilityWorked: true, ...NOTHING });
  });
  it('goes by the real character: "the Pukka" is wrong about a Lunatic who thinks so', () => {
    expect(guess('lunatic', 'pukka').deaths).toHaveLength(1);
    expect(guess('lunatic', 'lunatic').deaths).toEqual([]);
  });
  it('a drunk or poisoned Gambler is safe whatever they guess', () => {
    expect(guess('po', 'fool', { effects: [poisoned('gambler')] })).toMatchObject({ outcome: 'poisoned_no_effect', abilityWorked: false, ...NOTHING });
  });
  it('what protects from death protects the Gambler too', () => {
    const safe: ActiveEffect = { seatId: 'gambler', effect: 'safe', sourceSeatId: 'goon', sourceCharacterId: 'innkeeper', needsLiveSource: false };
    expect(guess('po', 'fool', { effects: [safe] })).toMatchObject({ outcome: 'blocked', blockedBy: 'innkeeper', deaths: [] });
  });
});

describe('the Courtier', () => {
  const name = (targetCharacterId: string | null, o: Partial<NightState> = {}) => resolve('courtier', { targetCharacterId }, o);
  const used = ['courtier', 'used', null];

  it('makes whoever holds the character drunk for three nights and three days', () => {
    const r = name('po');
    expect(r).toMatchObject({ outcome: 'recorded', abilityWorked: true });
    expect(effectsOf(r)).toEqual([['po', 'drunk', 'D4'], used]);
    expect(r.effects[0]).toMatchObject({ sourceSeatId: 'courtier', sourceCharacterId: 'courtier' });
    expect(effectsOf(name('po', { night: 1 }))[0]).toEqual(['po', 'drunk', 'D3']);
  });
  it('a character nobody holds: the use is spent, nobody is drunk', () => {
    expect(effectsOf(name('shabaloth'))).toEqual([used]);
    expect(effectsOf(name('pukka'))).toEqual([used]); // the Lunatic only believes it
  });
  it('a poisoned Courtier spends the use for nothing', () => {
    const r = name('po', { effects: [poisoned('courtier')] });
    expect(r).toMatchObject({ outcome: 'poisoned_no_effect', abilityWorked: false });
    expect(effectsOf(r)).toEqual([used]);
  });
  it('choosing nobody spends nothing', () => {
    expect(name(null)).toMatchObject({ outcome: 'no_action', ...NOTHING });
  });
  it('the drunkenness lasts only while the Courtier lives, and counts only while they are sober (ruling B13)', () => {
    expect(moduleFor('courtier').effectTraits).toEqual({ drunk: { needsLiveSource: true, needsHealthySource: true } });
  });
});

describe('the Professor', () => {
  const pick = (target: string, o: Partial<NightState> = {}) => resolve('professor', { targetSeatIds: [target] }, o);
  const used = [['professor', 'used', null]];

  it('brings a dead Townsfolk back', () => {
    const r = pick('fool');
    expect(r).toMatchObject({ outcome: 'recorded', abilityWorked: true, revivals: [{ seatId: 'fool' }] });
    expect(effectsOf(r)).toEqual(used);
  });
  it('a dead Outsider stays dead, and the use is spent', () => {
    for (const c of ['goon', 'lunatic']) {
      const r = pick(c, { seats: change(c, { alive: false, aliveAtDusk: false }) });
      expect(r).toMatchObject({ outcome: 'recorded', revivals: [] });
      expect(effectsOf(r)).toEqual(used);
    }
  });
  it('a poisoned Professor spends the use for nothing', () => {
    const r = pick('fool', { effects: [poisoned('professor')] });
    expect(r).toMatchObject({ outcome: 'poisoned_no_effect', abilityWorked: false, revivals: [] });
    expect(effectsOf(r)).toEqual(used);
  });
  it('someone who came back earlier tonight was no choice: the use is kept', () => {
    expect(pick('fool', { seats: change('fool', { alive: true }) })).toMatchObject({ outcome: 'no_action', ...NOTHING });
  });
  it('choosing nobody spends nothing', () => {
    expect(resolve('professor', {})).toMatchObject({ outcome: 'no_action', ...NOTHING });
  });
});

describe('the Exorcist', () => {
  const pick = (target: string, o: Partial<NightState> = {}) => resolve('exorcist', { targetSeatIds: [target] }, o);

  it('stops the Demon for the night and tells it who they are', () => {
    const r = pick('po');
    expect(r).toMatchObject({ outcome: 'recorded', abilityWorked: true });
    expect(effectsOf(r)).toEqual([['po', 'exorcised', 'N2']]);
    expect(r.infoFor).toEqual([{ seatId: 'po', draft: { type: 'players', playerSeatIds: ['exorcist'], characterId: 'exorcist' } }]);
  });
  it('nothing happens to anyone else, a Lunatic included', () => {
    for (const c of ['lunatic', 'assassin', 'fool', 'exorcist']) expect(pick(c)).toMatchObject({ outcome: 'recorded', abilityWorked: true, ...NOTHING });
  });
  it('a poisoned Exorcist stops nobody', () => {
    expect(pick('po', { effects: [poisoned('exorcist')] })).toMatchObject({ outcome: 'poisoned_no_effect', abilityWorked: false, ...NOTHING });
  });
});

describe('the Lunatic', () => {
  it('believes they are a Demon, has no working ability, and the Demon waits for them', () => {
    expect(moduleFor('lunatic')).toMatchObject({ showsAs: 'demon', neverWorks: true, demonWaitsForMe: true, toldToDemon: true });
  });
  it('is asked what their shown Demon is asked, on the nights it would be', () => {
    const lunatic = (shown: string): NightSeat => ({ seatId: 'x', characterId: 'lunatic', drunkShownCharacterId: shown, aliveAtDusk: true });
    expect(duskPromptFor(lunatic('pukka'), 1, null)).toMatchObject({ title: getCharacter('pukka').promptTitle, recordAs: 'night_action' });
    expect(duskPromptFor(lunatic('po'), 1, null)).toEqual(DECOY_PROMPT);
    expect(duskPromptFor(lunatic('po'), 3, null, { seats: SEATS, lastNight: null, lastActed: chose(), used: false })).toMatchObject({ count: 3 });
  });
});
