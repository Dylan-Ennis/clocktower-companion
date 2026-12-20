import { getCharacter } from '@/lib/characters';
import { moduleFor } from '../registry'; // installs the lookups isHealthy reads
import type { ActiveEffect, NightState, SeatState } from '../types';

const CAST = ['sailor', 'innkeeper', 'fool', 'tealady', 'po'];
const seatOf = (characterId: string, i: number): SeatState => ({
  seatId: characterId, seatNumber: i + 1, characterId, shownCharacterId: null,
  alignment: getCharacter(characterId).defaultAlignment, aliveAtDusk: true, alive: true,
});
const seats = CAST.map(seatOf);
const poisoned = (seatId: string): ActiveEffect =>
  ({ seatId, effect: 'poisoned', sourceSeatId: null, sourceCharacterId: null, needsLiveSource: false });
const resolve = (who: string, targets: string[], opts: Partial<NightState> = {}) =>
  moduleFor(who).resolve!({ seatId: who, actingAs: who, targetSeatIds: targets }, { night: 2, seats, effects: [], seed: 'game:N2', ...opts });
const effectsOf = (r: ReturnType<typeof resolve>) => r.effects.map(e => [e.seatId, e.effect, e.endsPhase]);

describe('the Sailor', () => {
  it('choosing a Townsfolk pre-fills them drunk until dusk, and the Storyteller may choose the Sailor instead', () => {
    const r = resolve('sailor', ['fool']);
    expect(r).toMatchObject({ outcome: 'recorded', abilityWorked: true, deaths: [], revivals: [], roleChanges: [], infoFor: [] });
    expect(effectsOf(r)).toEqual([['fool', 'drunk', 'D2']]);
    expect(r.effects[0]).toMatchObject({ sourceSeatId: 'sailor', sourceCharacterId: 'sailor' });
    expect(r.choices).toEqual([{ kind: 'pick_drunk', seatIds: ['fool', 'sailor'] }]);
  });

  it('choosing anyone who is not a Townsfolk pre-fills the Sailor drunk, and the Storyteller may choose the other', () => {
    for (const other of ['po', 'assassin', 'goon']) {
      const r = resolve('sailor', [other], { seats: [...seats, ...['assassin', 'goon'].map(seatOf)] });
      expect(effectsOf(r)).toEqual([['sailor', 'drunk', 'D2']]);
      expect(r.choices).toEqual([{ kind: 'pick_drunk', seatIds: [other, 'sailor'] }]);
    }
  });

  it('goes by the real character: someone who only believes they are a Townsfolk is not one', () => {
    const shown = seats.map(s => (s.seatId === 'po' ? { ...s, characterId: 'drunk', shownCharacterId: 'fool' } : s));
    expect(effectsOf(resolve('sailor', ['po'], { seats: shown }))).toEqual([['sailor', 'drunk', 'D2']]);
  });

  it('works on the first night too', () => {
    expect(effectsOf(resolve('sailor', ['fool'], { night: 1 }))).toEqual([['fool', 'drunk', 'D1']]);
  });

  it('choosing themself pre-fills the Sailor drunk, with nothing to choose', () => {
    const r = resolve('sailor', ['sailor']);
    expect(effectsOf(r)).toEqual([['sailor', 'drunk', 'D2']]);
    expect(r.choices).toEqual([]);
  });

  it('a poisoned Sailor makes nobody drunk', () => {
    expect(resolve('sailor', ['fool'], { effects: [poisoned('sailor')] }))
      .toMatchObject({ outcome: 'poisoned_no_effect', abilityWorked: false, effects: [], choices: [] });
  });
});

describe('the Innkeeper', () => {
  it('pre-fills both players safe tonight and one of them drunk until dusk, the same on every call', () => {
    const r = resolve('innkeeper', ['fool', 'tealady']);
    expect(r).toMatchObject({ outcome: 'recorded', abilityWorked: true });
    expect(effectsOf(r).slice(0, 2)).toEqual([['fool', 'safe', 'N2'], ['tealady', 'safe', 'N2']]);
    expect(r.effects).toHaveLength(3);
    expect(r.effects[2]).toMatchObject({ effect: 'drunk', endsPhase: 'D2' });
    expect(['fool', 'tealady']).toContain(r.effects[2].seatId);
    expect(r.choices).toEqual([{ kind: 'pick_drunk', seatIds: ['fool', 'tealady'] }]);
    for (let i = 0; i < 5; i++) expect(resolve('innkeeper', ['fool', 'tealady'])).toEqual(r);
  });

  it('the suggested drunk depends on the night, not always the same seat', () => {
    const picks = Array.from({ length: 20 }, (_, i) => resolve('innkeeper', ['fool', 'tealady'], { seed: `game:N${i + 2}` }).effects[2].seatId);
    expect(new Set(picks)).toEqual(new Set(['fool', 'tealady']));
  });

  it('what the Sailor and the Innkeeper did lasts only while they are alive, and counts only while they are sober (ruling B13)', () => {
    const both = { needsLiveSource: true, needsHealthySource: true };
    expect(moduleFor('sailor').effectTraits).toEqual({ drunk: both });
    expect(moduleFor('innkeeper').effectTraits).toEqual({ safe: both, drunk: both });
  });

  it('a poisoned Innkeeper does nothing', () => {
    expect(resolve('innkeeper', ['fool', 'tealady'], { effects: [poisoned('innkeeper')] }))
      .toMatchObject({ outcome: 'poisoned_no_effect', abilityWorked: false, effects: [], choices: [] });
  });
});
