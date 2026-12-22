import { checkInfo, infoGivenOnNight, infoKindFor, startInfoKindFor, renderInfo, suggestInfo, validDraft, type InfoContext, type InfoDraft, type InfoSeat } from '@/lib/rules/info';
import { getCharacter } from '@/lib/characters';
import { moduleFor } from '../registry';
import type { ActiveEffect } from '../types';

// A circle of 10: s1..s10, names P1..P10. Evil: the Godfather (4), the Devil's Advocate (8), the Po (7).
const CAST = ['grandmother', 'chambermaid', 'sailor', 'godfather', 'lunatic', 'goon', 'po', 'devilsadvocate', 'innkeeper', 'tealady'];
const seats = (chars: string[] = CAST, dead: number[] = []): InfoSeat[] =>
  chars.map((characterId, i) => ({
    seatId: `s${i + 1}`, seatNumber: i + 1, name: `P${i + 1}`, characterId, aliveNow: !dead.includes(i + 1), drunkShownCharacterId: null,
  }));
const ctx = (receiver: number, over: Partial<InfoContext> = {}): InfoContext => ({
  seats: seats(), receiverSeatId: `s${receiver}`, redHerringSeatId: null, picks: [], executedSeatId: null, poisonedSeatIds: [],
  bluffs: ['monk', 'mayor', 'soldier'], night: 1, seed: 'game:N1', wokeTonightSeatIds: [], effects: [], ...over,
});
const drunkOn = (seatId: string): ActiveEffect =>
  ({ seatId, effect: 'drunk', sourceSeatId: null, sourceCharacterId: null, needsLiveSource: false });

describe('which characters give info', () => {
  it('the four new ones have info hooks, and the Lunatic is told to the Demon', () => {
    for (const id of ['grandmother', 'chambermaid', 'godfather']) expect(infoKindFor(id)).toBe(id);
    // The Lunatic's fake Demon info is given at Start, with the role card, not at night.
    expect(infoKindFor('lunatic')).toBeNull();
    expect(startInfoKindFor('lunatic')).toBe('lunatic');
    expect(moduleFor('lunatic').toldToDemon).toBe(true);
    expect(moduleFor('grandmother').info!.onSent).toBeTypeOf('function');
  });
});

describe('the Grandmother', () => {
  it('suggests a good player other than herself, the same every time, and it is true', () => {
    const c = ctx(1);
    const d = suggestInfo('grandmother', c)!;
    expect(d).toEqual(suggestInfo('grandmother', ctx(1)));
    if (d.type !== 'character') throw new Error('expected a character draft');
    const grandchild = c.seats.find(s => s.seatId === d.playerSeatId)!;
    expect(grandchild.seatId).not.toBe('s1');
    expect(getCharacter(grandchild.characterId).defaultAlignment).toBe('good');
    expect(d.characterId).toBe(grandchild.characterId);
    expect(checkInfo('grandmother', d, c).truth).toBe('true');
    expect(validDraft('grandmother', d, c)).toBe(true);
  });

  it('picks by the seed: other nights or games can pick someone else, one seed never changes', () => {
    const picks = new Set(Array.from({ length: 30 }, (_, i) => (suggestInfo('grandmother', ctx(1, { seed: `g${i}:N1` })) as { playerSeatId: string }).playerSeatId));
    expect(picks.size).toBeGreaterThan(1);
    for (const p of picks) expect(['s4', 's7', 's8', 's1']).not.toContain(p);
  });

  it('gives nothing on later nights', () => {
    expect(suggestInfo('grandmother', ctx(1, { night: 2 }))).toBeNull();
  });

  it.each([1, 3])('keeps Travellers out of Grandmother readings on night %s, even after a revival', night => {
    const c = ctx(1, { seats: seats(['grandmother', 'traveller', 'po']), night, startsKnowingAgain: night > 1 });
    const traveller: InfoDraft = { type: 'character', characterId: 'traveller', playerSeatId: 's2' };
    expect(suggestInfo('grandmother', c)).toBeNull();
    expect(checkInfo('grandmother', traveller, c).truth).toBe('false');
    expect(validDraft('grandmother', traveller, c)).toBe(false);
    expect(moduleFor('grandmother').info!.onSent!(traveller, c)).toEqual([]);
  });

  it('a draft naming an evil player is false, even with their right character', () => {
    const c = ctx(1);
    expect(checkInfo('grandmother', { type: 'character', characterId: 'godfather', playerSeatId: 's4' }, c).truth).toBe('false');
    expect(checkInfo('grandmother', { type: 'character', characterId: 'po', playerSeatId: 's7' }, c).truth).toBe('false');
    expect(checkInfo('grandmother', { type: 'character', characterId: 'sailor', playerSeatId: 's2' }, c).truth).toBe('false');
    expect(checkInfo('grandmother', { type: 'character', characterId: 'sailor', playerSeatId: 's3' }, c).truth).toBe('true');
  });

  it('needs a player in the game, not herself', () => {
    const c = ctx(1);
    expect(validDraft('grandmother', { type: 'character', characterId: 'sailor' }, c)).toBe(false);
    expect(validDraft('grandmother', { type: 'character', characterId: 'sailor', playerSeatId: 'nope' }, c)).toBe(false);
    expect(validDraft('grandmother', { type: 'character', characterId: 'grandmother', playerSeatId: 's1' }, c)).toBe(false);
  });

  it('marks the grandchild only when she is healthy', () => {
    const draft: InfoDraft = { type: 'character', characterId: 'sailor', playerSeatId: 's3' };
    const onSent = moduleFor('grandmother').info!.onSent!;
    expect(onSent(draft, ctx(1))).toEqual([{
      seatId: 's3', effect: 'grandchild', sourceSeatId: 's1', sourceCharacterId: 'grandmother', needsLiveSource: true, endsPhase: null,
    }]);
    expect(onSent(draft, ctx(1, { effects: [drunkOn('s1')] }))).toEqual([]);
    expect(onSent(draft, ctx(1, { effects: [{ ...drunkOn('s1'), effect: 'poisoned' }] }))).toEqual([]);
    expect(onSent(draft, ctx(1, { effects: [drunkOn('s5')] }))).toHaveLength(1);
  });

  it('a Drunk who thinks they are the Grandmother marks nobody', () => {
    const drunkSeats = seats(['drunk', ...CAST.slice(1)]);
    const draft: InfoDraft = { type: 'character', characterId: 'sailor', playerSeatId: 's3' };
    expect(moduleFor('grandmother').info!.onSent!(draft, ctx(1, { seats: drunkSeats }))).toEqual([]);
  });

  it('has a sentence in our own words', () => {
    const text = renderInfo('grandmother', { type: 'character', characterId: 'sailor', playerSeatId: 's3' }, ctx(1));
    expect(text).toBe('Your grandchild is P3, the Sailor.');
  });
});

describe('the Chambermaid', () => {
  const picks = { picks: ['s3', 's9'] };
  it('suggests how many of her two picks woke tonight', () => {
    expect(suggestInfo('chambermaid', ctx(2, { ...picks, wokeTonightSeatIds: ['s3', 's9'] }))).toEqual({ type: 'number', number: 2 });
    expect(suggestInfo('chambermaid', ctx(2, { ...picks, wokeTonightSeatIds: ['s9', 's5'] }))).toEqual({ type: 'number', number: 1 });
    expect(suggestInfo('chambermaid', ctx(2, { ...picks, wokeTonightSeatIds: [] }))).toEqual({ type: 'number', number: 0 });
  });

  it('has nothing to suggest before she chooses', () => {
    expect(suggestInfo('chambermaid', ctx(2))).toBeNull();
  });

  it('checks a number against the real count', () => {
    const c = ctx(2, { ...picks, wokeTonightSeatIds: ['s3'] });
    expect(checkInfo('chambermaid', { type: 'number', number: 1 }, c)).toEqual({ truth: 'true', involvesRegistration: false });
    expect(checkInfo('chambermaid', { type: 'number', number: 2 }, c).truth).toBe('false');
  });

  it('accepts 0, 1 and 2 only', () => {
    const c = ctx(2, picks);
    for (const n of [0, 1, 2]) expect(validDraft('chambermaid', { type: 'number', number: n }, c)).toBe(true);
    for (const n of [-1, 3, 1.5]) expect(validDraft('chambermaid', { type: 'number', number: n }, c)).toBe(false);
    expect(validDraft('chambermaid', { type: 'character', characterId: 'sailor' }, c)).toBe(false);
  });

  it('has a sentence in our own words', () => {
    expect(renderInfo('chambermaid', { type: 'number', number: 1 }, ctx(2))).toBe('1 of the 2 players you chose woke tonight because of their own ability.');
    expect(renderInfo('chambermaid', { type: 'number', number: 0 }, ctx(2))).toBe('Neither of the players you chose woke tonight because of their own ability.');
  });
});

describe('the Godfather', () => {
  it('lists exactly the Outsiders in play, by their real characters', () => {
    const c = ctx(4);
    const d = suggestInfo('godfather', c)!;
    expect(d).toEqual({ type: 'characters', characterIds: ['lunatic', 'goon'] });
    expect(checkInfo('godfather', d, c).truth).toBe('true');
  });

  it('lists a Drunk as the Drunk', () => {
    const c = ctx(4, { seats: seats(CAST.map((x, i) => (i === 5 ? 'drunk' : x))) });
    expect(suggestInfo('godfather', c)).toEqual({ type: 'characters', characterIds: ['lunatic', 'drunk'] });
  });

  it('an empty list is the answer when there are none', () => {
    const c = ctx(4, { seats: seats(CAST.map((x, i) => (i === 4 || i === 5 ? 'sailor' : x))) });
    const d = suggestInfo('godfather', c)!;
    expect(d).toEqual({ type: 'characters', characterIds: [] });
    expect(renderInfo('godfather', d, c)).toBe('There are no Outsiders in play.');
  });

  it('a missing or extra character makes it false', () => {
    const c = ctx(4);
    expect(checkInfo('godfather', { type: 'characters', characterIds: ['lunatic'] }, c).truth).toBe('false');
    expect(checkInfo('godfather', { type: 'characters', characterIds: ['lunatic', 'goon', 'tinker'] }, c).truth).toBe('false');
    expect(checkInfo('godfather', { type: 'characters', characterIds: ['goon', 'lunatic'] }, c).truth).toBe('true');
  });

  it('gives nothing on later nights', () => {
    expect(suggestInfo('godfather', ctx(4, { night: 3 }))).toBeNull();
  });

  it('accepts a list of known, different characters', () => {
    const c = ctx(4);
    expect(validDraft('godfather', { type: 'characters', characterIds: ['goon'] }, c)).toBe(true);
    expect(validDraft('godfather', { type: 'characters', characterIds: [] }, c)).toBe(true);
    expect(validDraft('godfather', { type: 'characters', characterIds: ['goon', 'goon'] }, c)).toBe(false);
    expect(validDraft('godfather', { type: 'characters', characterIds: ['nobody'] }, c)).toBe(false);
  });

  it('has a sentence in our own words', () => {
    expect(renderInfo('godfather', { type: 'characters', characterIds: ['lunatic', 'goon'] }, ctx(4))).toBe('The Outsiders in play: Lunatic, Goon.');
  });
});

describe("the Lunatic's fake Demon info", () => {
  it('shows as many players as there are real Minions, never the Lunatic, never a real Minion', () => {
    for (let i = 0; i < 40; i++) {
      const c = ctx(5, { seed: `g${i}:N1` });
      const d = suggestInfo('lunatic', c);
      if (d?.type !== 'demon_info') throw new Error('expected demon info');
      expect(d.minionSeatIds).toHaveLength(2);
      expect(new Set(d.minionSeatIds).size).toBe(2);
      for (const id of d.minionSeatIds!) {
        expect(id).not.toBe('s5');
        expect(['s4', 's8']).not.toContain(id);
      }
      expect(d.bluffIds).toEqual(['monk', 'mayor', 'soldier']);
    }
  });

  it('is the same every time for the same seed', () => {
    expect(suggestInfo('lunatic', ctx(5))).toEqual(suggestInfo('lunatic', ctx(5)));
  });

  it('is not given in a game under the minimum for Demon info', () => {
    const six = seats(['lunatic', 'sailor', 'godfather', 'po', 'innkeeper', 'tealady']);
    expect(suggestInfo('lunatic', ctx(1, { seats: six }))).toBeNull();
    expect(validDraft('lunatic', { type: 'demon_info', minionSeatIds: ['s2'], bluffIds: ['monk', 'mayor', 'soldier'] }, ctx(1, { seats: six }))).toBe(false);
  });

  it('is not given after the first night', () => {
    expect(suggestInfo('lunatic', ctx(5, { night: 2 }))).toBeNull();
  });

  it('is never true or false: it is nothing the grimoire can check', () => {
    const c = ctx(5);
    expect(checkInfo('lunatic', suggestInfo('lunatic', c)!, c)).toEqual({ truth: 'n_a', involvesRegistration: false });
  });

  it('reads like the Demon info, with the shown players and characters', () => {
    const d: InfoDraft = { type: 'demon_info', minionSeatIds: ['s2', 's10'], bluffIds: ['monk', 'mayor', 'soldier'] };
    expect(renderInfo('lunatic', d, ctx(5))).toBe('Your Minions: P2, P10. Three characters not in play: Monk, Mayor, Soldier.');
  });

  it('accepts the right number of different other players and three different good characters', () => {
    const c = ctx(5);
    const ok = { type: 'demon_info' as const, minionSeatIds: ['s2', 's3'], bluffIds: ['monk', 'mayor', 'soldier'] };
    expect(validDraft('lunatic', ok, c)).toBe(true);
    expect(validDraft('lunatic', { ...ok, minionSeatIds: ['s2'] }, c)).toBe(false);
    expect(validDraft('lunatic', { ...ok, minionSeatIds: ['s2', 's2'] }, c)).toBe(false);
    expect(validDraft('lunatic', { ...ok, minionSeatIds: ['s2', 's5'] }, c)).toBe(false);
    expect(validDraft('lunatic', { ...ok, minionSeatIds: ['s2', 'nope'] }, c)).toBe(false);
    expect(validDraft('lunatic', { ...ok, bluffIds: ['monk', 'mayor'] }, c)).toBe(false);
    expect(validDraft('lunatic', { ...ok, bluffIds: ['monk', 'monk', 'soldier'] }, c)).toBe(false);
    expect(validDraft('lunatic', { ...ok, bluffIds: ['monk', 'mayor', 'imp'] }, c)).toBe(false);
    expect(validDraft('lunatic', { type: 'demon_info' }, c)).toBe(false);
  });

  it('keeps the real Demon info as it was without the overrides', () => {
    expect(renderInfo('demon_info', { type: 'demon_info' }, ctx(7))).toBe('Your Minions: P4, P8. Three characters not in play: Monk, Mayor, Soldier.');
  });
});

describe('the Demon is told who the Lunatic is', () => {
  it('"Your <character> is <player>" reads from a players draft', () => {
    const d: InfoDraft = { type: 'players', playerSeatIds: ['s5'], characterId: 'lunatic' };
    expect(renderInfo('demon_info', d, ctx(7))).toBe('Your Lunatic is P5.');
  });
  it('a players draft without a character is a plain list', () => {
    expect(renderInfo('demon_info', { type: 'players', playerSeatIds: ['s5', 's6'] }, ctx(7))).toBe('Players: P5, P6.');
  });
});

describe('info given on the first night only', () => {
  it('a draft is not valid on a later night, so a stale tab cannot send it', () => {
    const later = (receiver: number) => ctx(receiver, { night: 2 });
    expect(validDraft('grandmother', { type: 'character', characterId: 'sailor', playerSeatId: 's3' }, ctx(1))).toBe(true);
    expect(validDraft('grandmother', { type: 'character', characterId: 'sailor', playerSeatId: 's3' }, later(1))).toBe(false);
    expect(validDraft('godfather', { type: 'characters', characterIds: ['goon'] }, later(4))).toBe(false);
    expect(validDraft('lunatic', { type: 'demon_info', minionSeatIds: ['s2', 's3'], bluffIds: ['monk', 'mayor', 'soldier'] }, later(5))).toBe(false);
  });

  it('says which nights a character has info', () => {
    expect(infoGivenOnNight('godfather', 1)).toBe(true);
    expect(infoGivenOnNight('godfather', 2)).toBe(false);
    expect(infoGivenOnNight('grandmother', 2)).toBe(false);
    expect(infoGivenOnNight('chambermaid', 2)).toBe(true);
    expect(infoGivenOnNight('washerwoman', 1)).toBe(true);
  });
});

describe("the Lunatic's fake info reads like the real one", () => {
  it('lists the shown players in seat order, however the Storyteller picked them', () => {
    const d: InfoDraft = { type: 'demon_info', minionSeatIds: ['s10', 's2'], bluffIds: ['monk', 'mayor', 'soldier'] };
    expect(renderInfo('lunatic', d, ctx(5))).toBe('Your Minions: P2, P10. Three characters not in play: Monk, Mayor, Soldier.');
  });

  it('suggests them in seat order', () => {
    for (let i = 0; i < 40; i++) {
      const d = suggestInfo('lunatic', ctx(5, { seed: `g${i}:N1` }));
      if (d?.type !== 'demon_info') throw new Error('expected demon info');
      const numbers = d.minionSeatIds!.map(id => Number(id.slice(1)));
      expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    }
  });
});
