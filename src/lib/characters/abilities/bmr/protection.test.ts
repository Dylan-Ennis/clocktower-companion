import { getCharacter } from '@/lib/characters';
import { deathBlockedBy, deathOutcome, deathRedirectAllowed } from '../deaths';
import { moduleFor } from '../registry'; // installs the lookups the death check reads
import { buildNightState, sourceNeeds, type NightStep } from '../state';
import type { ActiveEffect, DeathCause, EffectKind, NightState, PlannedDeath, SeatState } from '../types';

const seat = (characterId: string, i: number): SeatState => ({
  seatId: characterId, seatNumber: i + 1, characterId, shownCharacterId: null,
  alignment: getCharacter(characterId).defaultAlignment, aliveAtDusk: true, alive: true,
});
/** A circle of players; each seat's id is its character. */
const circle = (...cast: string[]) => cast.map(seat);
const change = (seats: SeatState[], who: string, to: Partial<SeatState>) => seats.map(s => (s.seatId === who ? { ...s, ...to } : s));
const dead = (seats: SeatState[], ...who: string[]) => who.reduce((all, w) => change(all, w, { alive: false, aliveAtDusk: false }), seats);
const night = (seats: SeatState[], ...effects: ActiveEffect[]): NightState => ({ night: 2, seats, effects, seed: 'game:N2' });

/** An effect as the builder hands it on: with what its source's module says it needs. */
const effect = (seatId: string, kind: EffectKind, source: string | null = null): ActiveEffect =>
  ({ seatId, effect: kind, sourceSeatId: source, sourceCharacterId: source, ...sourceNeeds(source, kind) });
const death = (seatId: string, cause: DeathCause = 'demon_kill', more: Partial<PlannedDeath> = {}): PlannedDeath =>
  ({ seatId, cause, sourceCharacterId: 'po', sourceSeatId: 'po', ...more });
const LANDS = { lands: true, blockedBy: null, extraEffects: [] };
const stoppedBy = (blockedBy: string) => ({ lands: false, blockedBy, extraEffects: [] });
const NIGHT_CAUSES: DeathCause[] = ['demon_kill', 'ability', 'other'];

describe('the Tea Lady', () => {
  const seats = circle('tealady', 'gossip', 'pacifist', 'gambler', 'po', 'goon');

  it('keeps both living neighbours from any death while both are good', () => {
    for (const who of ['gossip', 'goon']) {
      for (const cause of [...NIGHT_CAUSES, 'execution'] as const) expect(deathOutcome(death(who, cause), night(seats))).toEqual(stoppedBy('tealady'));
    }
  });

  it('protects nobody else, herself included', () => {
    for (const who of ['tealady', 'pacifist']) expect(deathOutcome(death(who), night(seats))).toEqual(LANDS);
  });

  it('protects neither neighbour when one of them is evil now, whatever their character', () => {
    for (const evil of ['gossip', 'goon']) {
      const turned = change(seats, evil, { alignment: 'evil' });
      for (const who of ['gossip', 'goon']) expect(deathOutcome(death(who), night(turned))).toEqual(LANDS);
    }
  });

  it('looks past the dead to the nearest living player on each side', () => {
    const state = night(dead(seats, 'gossip'));
    expect(deathOutcome(death('pacifist'), state)).toEqual(stoppedBy('tealady'));
    // With the Goon dead too, the neighbour on that side is the Demon.
    expect(deathOutcome(death('pacifist'), night(dead(seats, 'gossip', 'goon')))).toEqual(LANDS);
  });

  it('a poisoned, drunk or dead Tea Lady protects nobody, nor does a Drunk who thinks they are her', () => {
    const states = [
      night(seats, effect('tealady', 'poisoned')), night(seats, effect('tealady', 'drunk', 'sailor')), night(dead(seats, 'tealady')),
      night(change(seats, 'tealady', { characterId: 'drunk', shownCharacterId: 'tealady' })),
    ];
    for (const s of states) expect(deathOutcome(death('gossip'), s)).toEqual(LANDS);
  });
});

describe('the Fool', () => {
  const seats = circle('fool', 'po', 'gossip', 'innkeeper', 'mastermind', 'devilsadvocate');
  const used = { seatId: 'fool', effect: 'used', sourceSeatId: 'fool', sourceCharacterId: 'fool', needsLiveSource: false, endsPhase: null };

  it('survives the first death, by any cause, and is marked as used; the second lands', () => {
    for (const cause of [...NIGHT_CAUSES, 'execution'] as const) {
      const first = deathOutcome(death('fool', cause), night(seats));
      expect(first).toEqual({ lands: false, blockedBy: 'fool', extraEffects: [used] });
      expect(deathOutcome(death('fool', cause), night(seats, ...first.extraEffects))).toEqual(LANDS);
    }
  });

  it('dies while drunk or poisoned, with the ability unspent', () => {
    for (const kind of ['drunk', 'poisoned'] as const) expect(deathOutcome(death('fool'), night(seats, effect('fool', kind)))).toEqual(LANDS);
  });

  it('keeps the ability when something else already saved them', () => {
    const drunkNow = effect('gossip', 'drunk', 'innkeeper');
    expect(deathOutcome(death('fool'), night(seats, effect('fool', 'safe', 'innkeeper'), drunkNow))).toEqual(stoppedBy('innkeeper'));
    expect(deathOutcome(death('fool', 'execution'), night(seats, effect('fool', 'protected', 'devilsadvocate')))).toEqual(stoppedBy('devilsadvocate'));
    // The Tea Lady sits after the Fool, so seat order alone would ask the Fool first.
    expect(deathOutcome(death('fool'), night(circle('fool', 'tealady', 'gossip', 'po')))).toEqual(stoppedBy('tealady'));
  });

  it('uses the ability when the other protection does not work', () => {
    const state = night(seats, effect('fool', 'safe', 'innkeeper'), effect('innkeeper', 'drunk', 'innkeeper'));
    expect(deathOutcome(death('fool'), state)).toMatchObject({ lands: false, blockedBy: 'fool', extraEffects: [used] });
  });

  it('saves nobody else', () => {
    expect(deathOutcome(death('gossip'), night(seats))).toEqual(LANDS);
  });
});

describe('the Sailor', () => {
  const seats = circle('sailor', 'gossip', 'po');
  it('cannot die while healthy', () => {
    for (const cause of [...NIGHT_CAUSES, 'execution'] as const) expect(deathOutcome(death('sailor', cause), night(seats))).toEqual(stoppedBy('sailor'));
    expect(deathOutcome(death('gossip'), night(seats))).toEqual(LANDS);
  });
  it('dies while drunk, even from their own drink, or poisoned', () => {
    for (const e of [effect('sailor', 'drunk', 'sailor'), effect('sailor', 'poisoned')]) expect(deathOutcome(death('sailor'), night(seats, e))).toEqual(LANDS);
  });
});

describe('the Innkeeper', () => {
  const seats = circle('innkeeper', 'gossip', 'gambler', 'po', 'sailor');
  const safe = [effect('gossip', 'safe', 'innkeeper'), effect('gambler', 'safe', 'innkeeper')];

  it('keeps the chosen players from every death but an execution', () => {
    for (const cause of NIGHT_CAUSES) {
      for (const who of ['gossip', 'gambler']) expect(deathOutcome(death(who, cause), night(seats, ...safe))).toEqual(stoppedBy('innkeeper'));
    }
    expect(deathOutcome(death('gossip', 'execution'), night(seats, ...safe))).toEqual(LANDS);
  });

  it('a player they made drunk is not protected by that', () => {
    expect(deathOutcome(death('gossip'), night(seats, effect('gossip', 'drunk', 'innkeeper')))).toEqual(LANDS);
  });

  /** The state after the Innkeeper's confirmed step, with `drunk` as the Storyteller's pick, and anything else confirmed later. */
  const after = (targets: string[], drunk: string, later: NightStep[] = []) => {
    const action = { seatId: 'innkeeper', actingAs: 'innkeeper', targetSeatIds: targets };
    const r = moduleFor('innkeeper').resolve!(action, night(seats));
    const confirmed = { ...r, effects: r.effects.map(e => (e.effect === 'drunk' ? { ...e, seatId: drunk } : e)) };
    const steps = [{ seatId: 'innkeeper', actingAs: 'innkeeper', order: 4, action, confirmed }, ...later];
    return buildNightState({ night: 2, seats, carried: [], overrides: {}, steps }, steps.length);
  };

  it('drunk from their own pick, they protect nobody', () => {
    expect(deathOutcome(death('gossip'), after(['innkeeper', 'gossip'], 'gossip'))).toEqual(stoppedBy('innkeeper'));
    const drunk = after(['innkeeper', 'gossip'], 'innkeeper');
    for (const who of ['gossip', 'innkeeper']) expect(deathOutcome(death(who), drunk)).toEqual(LANDS);
  });

  it('once they are dead, they protect nobody', () => {
    const killed = moduleFor('innkeeper').resolve!({ seatId: 'innkeeper', actingAs: 'innkeeper', targetSeatIds: [] }, night(seats));
    const demon = { seatId: 'po', actingAs: 'po', order: 12, action: null, confirmed: { ...killed, deaths: [death('innkeeper')] } };
    expect(deathOutcome(death('gossip', 'ability'), after(['gossip', 'gambler'], 'gambler', [demon]))).toEqual(LANDS);
  });
});

describe('the Devil’s Advocate', () => {
  const seats = circle('devilsadvocate', 'gossip', 'po', 'sailor');
  const resolve = (targets: string[], ...effects: ActiveEffect[]) =>
    moduleFor('devilsadvocate').resolve!({ seatId: 'devilsadvocate', actingAs: 'devilsadvocate', targetSeatIds: targets }, night(seats, ...effects));

  it('protects the chosen player until the next dusk', () => {
    expect(resolve(['gossip'])).toMatchObject({
      outcome: 'recorded', abilityWorked: true, deaths: [], choices: [],
      effects: [{ seatId: 'gossip', effect: 'protected', sourceSeatId: 'devilsadvocate', sourceCharacterId: 'devilsadvocate', endsPhase: 'D2' }],
    });
    expect(resolve([])).toMatchObject({ outcome: 'no_action', effects: [] });
    expect(resolve(['gossip'], effect('devilsadvocate', 'poisoned'))).toMatchObject({ outcome: 'poisoned_no_effect', abilityWorked: false, effects: [] });
  });

  it('stops an execution and nothing else', () => {
    const state = night(seats, effect('gossip', 'protected', 'devilsadvocate'));
    expect(deathOutcome(death('gossip', 'execution'), state)).toEqual(stoppedBy('devilsadvocate'));
    for (const cause of NIGHT_CAUSES) expect(deathOutcome(death('gossip', cause), state)).toEqual(LANDS);
  });

  it('protects only while they are healthy and alive', () => {
    expect(sourceNeeds('devilsadvocate', 'protected')).toEqual({ needsLiveSource: true, needsHealthySource: true });
    const state = night(seats, effect('gossip', 'protected', 'devilsadvocate'), effect('devilsadvocate', 'drunk', 'sailor'));
    expect(deathOutcome(death('gossip', 'execution'), state)).toEqual(LANDS);
  });
});

describe('the Assassin', () => {
  const seats = circle('tealady', 'gossip', 'po', 'assassin', 'fool', 'sailor', 'innkeeper');
  const resolve = (targets: string[], state = night(seats)) =>
    moduleFor('assassin').resolve!({ seatId: 'assassin', actingAs: 'assassin', targetSeatIds: targets }, state);
  const usedByAssassin = { seatId: 'assassin', effect: 'used', sourceSeatId: 'assassin', sourceCharacterId: 'assassin' };

  it('Review Focus 3: kills a neighbour the Tea Lady protects', () => {
    expect(deathOutcome(death('gossip'), night(seats))).toEqual(stoppedBy('tealady'));
    expect(resolve(['gossip']).deaths).toEqual([
      { seatId: 'gossip', cause: 'ability', sourceCharacterId: 'assassin', sourceSeatId: 'assassin', unstoppable: true },
    ]);
  });

  it('kills the Fool without using the Fool’s ability', () => {
    const r = resolve(['fool']);
    expect(r).toMatchObject({ abilityWorked: true, deaths: [{ seatId: 'fool' }], effects: [usedByAssassin] });
    expect(r.effects).toHaveLength(1);
  });

  it('kills a healthy Sailor and a player the Innkeeper made safe', () => {
    const state = night(seats, effect('gossip', 'safe', 'innkeeper'), effect('gossip', 'protected', 'monk'));
    for (const who of ['sailor', 'gossip']) expect(resolve([who], state).deaths).toHaveLength(1);
  });

  it('poisoned or drunk kills nobody, and the one use is spent', () => {
    const r = resolve(['gossip'], night(seats, effect('assassin', 'poisoned')));
    expect(r).toMatchObject({ outcome: 'poisoned_no_effect', abilityWorked: false, deaths: [], effects: [usedByAssassin] });
  });

  it('choosing nobody keeps the ability', () => {
    expect(resolve([])).toMatchObject({ outcome: 'no_action', deaths: [], effects: [] });
    expect(resolve([], night(seats, effect('assassin', 'poisoned')))).toMatchObject({ outcome: 'no_action', effects: [] });
  });

  it('may choose a dead player: no second death, and the use is spent', () => {
    expect(resolve(['gossip'], night(dead(seats, 'gossip')))).toMatchObject({ outcome: 'recorded', deaths: [], effects: [usedByAssassin] });
  });
});

describe('the death check itself', () => {
  it('the dead do not die again, not even from a death nothing can stop, and no ability is used', () => {
    const state = night(dead(circle('fool', 'po', 'gossip'), 'fool', 'gossip'));
    for (const who of ['fool', 'gossip']) {
      for (const unstoppable of [false, true]) {
        expect(deathOutcome(death(who, 'demon_kill', { unstoppable }), state)).toEqual({ lands: false, blockedBy: null, extraEffects: [] });
      }
    }
  });

  it('the Monk and the Storyteller’s own protection stop what the Demon does, and nothing else', () => {
    const seats = circle('monk', 'empath', 'imp', 'chef');
    for (const [source, name] of [['monk', 'monk'], [null, 'storyteller']] as const) {
      const state = night(seats, effect('empath', 'protected', source), effect('imp', 'protected', source));
      expect(deathBlockedBy(death('empath'), state)).toBe(name);
      expect(deathBlockedBy(death('imp', 'starpass_self_kill'), state)).toBe(name);
      for (const cause of ['execution', 'ability', 'slayer_shot', 'other'] as const) expect(deathBlockedBy(death('empath', cause), state)).toBeNull();
      expect(deathBlockedBy(death('chef'), state)).toBeNull();
    }
  });

  it('an unstoppable death cannot be moved by the Mayor either', () => {
    const state = night(circle('mayor', 'imp', 'chef'));
    expect(deathRedirectAllowed(death('mayor'), state)).toBe(true);
    expect(deathRedirectAllowed(death('mayor', 'demon_kill', { unstoppable: true }), state)).toBe(false);
  });

  it('the Imp’s kill goes through it: a Sailor is not killed, and the Fool’s use is part of the result', () => {
    const imp = (target: string) =>
      moduleFor('imp').resolve!({ seatId: 'imp', actingAs: 'imp', targetSeatIds: [target] }, night(circle('imp', 'sailor', 'fool', 'chef')));
    expect(imp('sailor')).toMatchObject({ outcome: 'blocked', blockedBy: 'sailor', deaths: [], effects: [] });
    expect(imp('fool')).toMatchObject({ outcome: 'blocked', blockedBy: 'fool', deaths: [], effects: [{ seatId: 'fool', effect: 'used' }] });
  });
});
