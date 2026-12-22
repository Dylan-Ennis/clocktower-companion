import { getCharacter } from '@/lib/characters';
import { buildNightChecklist, type NightContext, type NightSeat } from '@/lib/rules/nightChecklist';
import { DECOY_PROMPT, duskPromptFor } from '@/lib/rules/prompts';
import { deathOutcome, landDeaths } from '../deaths';
import { moduleFor } from '../registry'; // installs the lookups the death check reads
import { allowedResults, resolution } from '../resolution';
import { buildNightState, drunkAt, sourceNeeds, standingAt, type NightInput, type NightStep } from '../state';
import type { ActionInput, ActiveEffect, DeathCause, EffectKind, NightState, PlannedDeath, Resolution, SeatState, StepResult, WakeContext } from '../types';

const seat = (characterId: string, i: number): SeatState => ({
  seatId: characterId, seatNumber: i + 1, characterId, shownCharacterId: null,
  alignment: getCharacter(characterId).defaultAlignment, aliveAtDusk: true, alive: true,
});
/** A circle of players; each seat's id is its character. */
const circle = (...cast: string[]) => cast.map(seat);
const dead = (seats: SeatState[], ...who: string[]) => seats.map(s => (who.includes(s.seatId) ? { ...s, alive: false, aliveAtDusk: false } : s));
const night = (seats: SeatState[], effects: ActiveEffect[] = [], more: Partial<NightState> = {}): NightState => ({ night: 3, seats, effects, seed: 'game:N3', ...more });
/** An effect as the builder hands it on: with what its source's module says it needs. */
const effect = (seatId: string, kind: EffectKind, source: string | null = null, endsPhase: string | null = null): ActiveEffect =>
  ({ seatId, effect: kind, sourceSeatId: source, sourceCharacterId: source, endsPhase, ...sourceNeeds(source, kind) });
const act = (who: string, state: NightState, ...targetSeatIds: string[]): Resolution => {
  const action: ActionInput = { seatId: who, actingAs: who, targetSeatIds };
  return moduleFor(who).resolve!(action, state);
};
const died = (r: Resolution) => r.deaths.map(d => d.seatId);
const made = (r: Resolution) => r.effects.map(e => [e.seatId, e.effect, e.endsPhase ?? null]);
const kill = (seatId: string, by: string, cause: DeathCause = 'demon_kill', more: Partial<PlannedDeath> = {}): PlannedDeath =>
  ({ seatId, cause, sourceCharacterId: by, sourceSeatId: by, ...more });

describe('the Zombuul', () => {
  const CAST = circle('zombuul', 'sailor', 'gossip', 'pacifist', 'tealady', 'minstrel', 'goon');
  const looksDead = [effect('zombuul', 'appears_dead', 'zombuul'), effect('zombuul', 'used', 'zombuul')];

  describe('wakes only after a day nobody died', () => {
    const DEATH = { seatId: 'gossip', characterId: 'gossip', team: 'townsfolk' as const, cause: 'execution' as const };
    const seats: NightSeat[] = ['zombuul', 'sailor', 'gossip', 'lunatic'].map(c => (
      { seatId: c, characterId: c, drunkShownCharacterId: c === 'lunatic' ? 'zombuul' : null, aliveAtDusk: c !== 'gossip' }));
    const ctx = (o: Partial<NightContext> = {}): NightContext =>
      ({ scriptId: 'bad-moon-rising', night: 2, playerCount: 4, seats, executedToday: false, becameDemonTodaySeatId: null, ...o });
    const rows = (c: NightContext) => buildNightChecklist(c).flatMap(s => (s.kind === 'character' && s.actingAs === 'zombuul' ? [s.seatId] : []));

    it('the checklist: a row after a quiet day, none after a death, for a Lunatic shown it too', () => {
      expect(rows(ctx({ today: { deaths: [], dayAbilities: [] } }))).toEqual(['lunatic', 'zombuul']);
      expect(rows(ctx())).toEqual(['lunatic', 'zombuul']);
      expect(rows(ctx({ today: { deaths: [DEATH], dayAbilities: [] } }))).toEqual([]);
    });

    it('someone executed who was already dead is not a death', () => {
      expect(rows(ctx({ executedToday: true }))).toEqual(['lunatic', 'zombuul']);
    });

    it('deaths of the night itself do not count', () => {
      expect(rows(ctx({ tonightDeaths: [{ seatId: 'sailor', cause: 'ability' }] }))).toEqual(['lunatic', 'zombuul']);
    });

    it('the phone: the real question after a quiet day, the decoy after a death', () => {
      const history = { seats, lastNight: null, lastActed: null, used: false, executedToday: false };
      for (const who of [seats[0], seats[3]]) {
        expect(duskPromptFor(who, 2, null, { ...history, today: { deaths: [], dayAbilities: [] } }).recordAs).toBe('night_action');
        expect(duskPromptFor(who, 2, null, { ...history, today: { deaths: [DEATH], dayAbilities: [] } })).toEqual(DECOY_PROMPT);
      }
      // Nobody else's question depends on it.
      expect(duskPromptFor(seats[1], 2, null, { ...history, today: { deaths: [DEATH], dayAbilities: [] } }).recordAs).toBe('night_action');
    });

    it('its module only reads the day', () => {
      const wake: WakeContext = {
        night: 2, seat: CAST[0], executedToday: true, becameDemonTodaySeatId: null, today: { deaths: [], dayAbilities: [] }, tonightDeaths: [],
      };
      expect(moduleFor('zombuul').wakes!(wake)).toBe(true);
      expect(moduleFor('zombuul').wakes!({ ...wake, today: { ...wake.today, deaths: [DEATH] } })).toBe(false);
    });
  });

  it('kills one player', () => {
    expect(act('zombuul', night(CAST), 'gossip')).toMatchObject({ outcome: 'kill_succeeded', abilityWorked: true, deaths: [kill('gossip', 'zombuul')], effects: [] });
    expect(act('zombuul', night(CAST, [effect('zombuul', 'drunk')]), 'gossip')).toMatchObject({ outcome: 'poisoned_no_effect', abilityWorked: false, deaths: [] });
    expect(act('zombuul', night(CAST), 'pacifist')).toMatchObject({ outcome: 'blocked', blockedBy: 'tealady', deaths: [] });
    expect(act('zombuul', night(dead(CAST, 'gossip')), 'gossip')).toMatchObject({ outcome: 'recorded', deaths: [] });
    expect(act('zombuul', night(CAST))).toMatchObject({ outcome: 'no_action', deaths: [] });
  });

  it.each<DeathCause>(['execution', 'demon_kill', 'ability', 'other'])('the first death (%s) only seems to happen', cause => {
    expect(deathOutcome(kill('zombuul', 'gossip', cause), night(CAST))).toEqual({
      lands: true, onlySeems: true, blockedBy: null,
      extraEffects: ['appears_dead', 'used'].map(e => ({
        seatId: 'zombuul', effect: e, sourceSeatId: 'zombuul', sourceCharacterId: 'zombuul', needsLiveSource: false, endsPhase: null,
      })),
    });
  });

  it('the second death is real', () => {
    expect(deathOutcome(kill('zombuul', 'gossip', 'execution'), night(CAST, looksDead))).toEqual({ lands: true, blockedBy: null, extraEffects: [] });
  });

  it('a poisoned or drunk Zombuul dies for real the first time, and so does one hit by a death nothing can stop', () => {
    const real = { lands: true, blockedBy: null, extraEffects: [] };
    expect(deathOutcome(kill('zombuul', 'gossip'), night(CAST, [effect('zombuul', 'poisoned')]))).toEqual(real);
    expect(deathOutcome(kill('zombuul', 'gossip'), night(CAST, [effect('zombuul', 'drunk', 'sailor')]))).toEqual(real);
    expect(deathOutcome(kill('zombuul', 'assassin', 'ability', { unstoppable: true }), night(CAST))).toEqual(real);
  });

  it('something that saves it leaves the ability unused', () => {
    expect(deathOutcome(kill('zombuul', 'gossip', 'ability'), night([...CAST, seat('innkeeper', 7)], [effect('zombuul', 'safe', 'innkeeper')])))
      .toEqual({ lands: false, blockedBy: 'innkeeper', extraEffects: [] });
  });

  it('it may choose itself, and then seems to die', () => {
    const r = act('zombuul', night(CAST), 'zombuul');
    expect(r).toMatchObject({ outcome: 'kill_succeeded', deaths: [{ seatId: 'zombuul' }] });
    expect(made(r)).toEqual([['zombuul', 'appears_dead', null], ['zombuul', 'used', null]]);
  });

  describe('in the night that follows', () => {
    const step = (confirmed: Resolution | null): NightStep => ({ seatId: 'gossip', actingAs: 'gossip', order: 1, action: null, confirmed });
    const input = (steps: NightStep[]): NightInput => ({ night: 3, seats: CAST, carried: [], overrides: {}, steps });
    const faked = resolution('recorded', { deaths: [kill('zombuul', 'gossip', 'ability')], effects: looksDead });
    const alive = (steps: NightStep[]) => buildNightState(input(steps), steps.length).seats.find(s => s.seatId === 'zombuul')!.alive;

    it('a saved death that only seemed to happen leaves the seat alive; a later one does not', () => {
      expect(alive([step(faked)])).toBe(true);
      expect(alive([step(faked), step(resolution('recorded', { deaths: [kill('zombuul', 'gossip', 'ability')] }))])).toBe(false);
    });

    it('two deaths saved together (marked by hand): the first seems, the second is real', () => {
      expect(alive([step(resolution('recorded', { deaths: [kill('zombuul', 'x', 'other'), kill('zombuul', 'x', 'other')], effects: looksDead }))])).toBe(false);
    });
  });

  it('is no living neighbour for the Tea Lady once it looks dead (wiki)', () => {
    const seats = circle('tealady', 'zombuul', 'gossip', 'pacifist', 'goon');
    const at = (who: string, effects: ActiveEffect[]) => deathOutcome(kill(who, 'zombuul'), night(seats, effects)).blockedBy;
    expect(at('goon', [])).toBeNull(); // the Zombuul beside her is evil
    expect(at('goon', looksDead)).toBe('tealady');
    expect(at('gossip', looksDead)).toBe('tealady');
  });

  it('the Professor may choose it once it looks dead: the use is spent and nothing happens', () => {
    const seats = circle('professor', 'zombuul', 'gossip');
    const r = act('professor', night(seats, looksDead), 'zombuul');
    expect(r).toMatchObject({ outcome: 'recorded', revivals: [] });
    expect(made(r)).toEqual([['professor', 'used', null]]);
    expect(act('professor', night(seats), 'zombuul')).toMatchObject({ outcome: 'no_action', effects: [] });
  });
});

describe('several deaths in one step', () => {
  const seats = circle('po', 'gossip', 'tealady', 'pacifist', 'fool', 'innkeeper', 'goon');
  const land = (state: NightState, ...who: string[]) => {
    const r = landDeaths(who.map(w => kill(w, 'po')), state);
    return { died: r.deaths.map(d => d.seatId), effects: r.effects.map(e => [e.seatId, e.effect]), blockedBy: r.blockedBy ?? null };
  };

  it('each is judged with the earlier ones done: a Tea Lady killed first keeps nobody safe', () => {
    expect(land(night(seats), 'tealady', 'gossip')).toEqual({ died: ['tealady', 'gossip'], effects: [], blockedBy: null });
    expect(land(night(seats), 'gossip', 'tealady')).toEqual({ died: ['tealady'], effects: [], blockedBy: 'tealady' });
  });

  it('an Innkeeper killed first keeps nobody safe either', () => {
    const safe = [effect('gossip', 'safe', 'innkeeper', 'N3')];
    expect(land(night(dead(seats, 'tealady'), safe), 'innkeeper', 'gossip').died).toEqual(['innkeeper', 'gossip']);
    expect(land(night(dead(seats, 'tealady'), safe), 'gossip', 'innkeeper').died).toEqual(['innkeeper']);
  });

  it('keeps what a stopped death used up, and names the first who stopped one', () => {
    expect(land(night(dead(seats, 'tealady')), 'fool', 'gossip')).toEqual({ died: ['gossip'], effects: [['fool', 'used']], blockedBy: 'fool' });
  });

  it('stops once whoever kills is dead', () => {
    expect(land(night(dead(seats, 'tealady')), 'po', 'gossip').died).toEqual(['po']);
  });

  it('says who survives and what saved them; someone already dead is no survivor', () => {
    const survivors = (state: NightState, ...who: string[]) => act('po', state, ...who).survivors;
    expect(survivors(night(seats), 'gossip', 'pacifist', 'fool')).toEqual([
      { seatId: 'gossip', savedBy: 'tealady' }, { seatId: 'pacifist', savedBy: 'tealady' }, { seatId: 'fool', savedBy: 'fool' }]);
    expect(survivors(night(dead(seats, 'tealady')), 'po', 'gossip', 'goon')).toEqual([{ seatId: 'gossip', savedBy: null }, { seatId: 'goon', savedBy: null }]);
    expect(survivors(night(dead(seats, 'tealady')), 'tealady', 'gossip') ?? []).toEqual([]);
  });
});

describe('the Pukka', () => {
  const CAST = circle('pukka', 'sailor', 'fool', 'innkeeper', 'gossip', 'minstrel', 'goon');
  const poison = (who: string, endsPhase = 'N3') => effect(who, 'poisoned', 'pukka', endsPhase);

  it('night 1: poisons until the end of the next night, and nobody dies', () => {
    const r = act('pukka', night(CAST, [], { night: 1 }), 'gossip');
    expect(r).toMatchObject({ outcome: 'recorded', deaths: [] });
    expect(made(r)).toEqual([['gossip', 'poisoned', 'N2']]);
  });

  it('its poison needs a living, healthy Pukka', () => {
    expect(sourceNeeds('pukka', 'poisoned')).toEqual({ needsLiveSource: true, needsHealthySource: true });
  });

  it('later nights: the new choice is poisoned and last night’s victim dies', () => {
    const r = act('pukka', night(CAST, [poison('gossip')]), 'minstrel');
    expect(r).toMatchObject({ outcome: 'kill_succeeded', deaths: [kill('gossip', 'pukka')] });
    expect(made(r)).toEqual([['minstrel', 'poisoned', 'N4']]);
  });

  it('the victim dies while still poisoned: a Fool or a Sailor gets no help from their ability (wiki)', () => {
    expect(died(act('pukka', night(CAST, [poison('fool')]), 'minstrel'))).toEqual(['fool']);
    expect(died(act('pukka', night(CAST, [poison('sailor')]), 'minstrel'))).toEqual(['sailor']);
  });

  it('poison from anyone else kills nobody', () => {
    expect(died(act('pukka', night(CAST, [effect('gossip', 'poisoned')]), 'minstrel'))).toEqual([]);
  });

  it('exorcised (no choice reaches it): the old victim still dies and nobody new is poisoned', () => {
    const r = act('pukka', night(CAST, [poison('gossip')]));
    expect(died(r)).toEqual(['gossip']);
    expect(r.effects).toEqual([]);
  });

  it('a victim who died meanwhile gets no second death', () => {
    expect(act('pukka', night(dead(CAST, 'gossip'), [poison('gossip')]), 'minstrel')).toMatchObject({ outcome: 'recorded', deaths: [] });
  });

  it('choosing the same player again: they die tonight', () => {
    const r = act('pukka', night(CAST, [poison('gossip')]), 'gossip');
    expect(died(r)).toEqual(['gossip']);
    expect(made(r)).toEqual([['gossip', 'poisoned', 'N4']]);
  });

  it('poisoning the Innkeeper takes the old victim’s protection away first (wiki: the choice comes before the death)', () => {
    const r = act('pukka', night(CAST, [poison('gossip'), effect('gossip', 'safe', 'innkeeper', 'N3')]), 'innkeeper');
    expect(died(r)).toEqual(['gossip']);
  });

  it('drunk or poisoned: the new choice is wasted, nobody dies, and the old poison waits for a later night', () => {
    const r = act('pukka', night(CAST, [poison('gossip'), effect('pukka', 'drunk')]), 'minstrel');
    expect(r).toMatchObject({ outcome: 'poisoned_no_effect', abilityWorked: false, deaths: [] });
    expect(made(r)).toEqual([['gossip', 'poisoned', 'N4']]);
    expect(act('pukka', night(CAST, [effect('pukka', 'drunk')]), 'minstrel')).toMatchObject({ outcome: 'poisoned_no_effect', effects: [] });
  });

  it('a Pukka that chose itself dies the next night', () => {
    expect(died(act('pukka', night(CAST, [poison('pukka')]), 'minstrel'))).toEqual(['pukka']);
    // Dead, it has no other victim to keep poisoned.
    expect(made(act('pukka', night(CAST, [poison('pukka'), poison('gossip')]), 'minstrel'))).toEqual([['minstrel', 'poisoned', 'N4']]);
  });

  it('its own new poison makes it drunk (it was sober only because of the player it chose): nobody dies, and the old poison waits', () => {
    const cast = circle('pukka', 'sailor', 'courtier', 'gossip', 'goon');
    // The Courtier made the Pukka drunk, but the Sailor made the Courtier drunk. Poison the Sailor, and the Courtier works again.
    const state = night(cast, [poison('gossip'), effect('pukka', 'drunk', 'courtier'), effect('courtier', 'drunk', 'sailor', 'D3')]);
    const r = act('pukka', state, 'sailor');
    expect(died(r)).toEqual([]);
    expect(made(r)).toEqual([['sailor', 'poisoned', 'N4'], ['gossip', 'poisoned', 'N4']]);
    expect(r.survivors).toEqual([{ seatId: 'gossip', savedBy: null }]);
    expect(made(act('pukka', state, 'goon'))).toEqual([['goon', 'poisoned', 'N4']]); // anyone else: it stays sober and kills
    expect(died(act('pukka', state, 'goon'))).toEqual(['gossip']);
  });

  describe('in the night order', () => {
    const steps = (confirmed: Resolution | null): NightStep[] => [
      { seatId: 'pukka', actingAs: 'pukka', order: 1, action: null, confirmed }, { seatId: 'minstrel', actingAs: 'minstrel', order: 2, action: null, confirmed: null }];
    const after = (effects: ActiveEffect[], target: string, seats = CAST) => {
      const input = (s: NightStep[]): NightInput => ({ night: 3, seats, carried: effects, overrides: {}, steps: s });
      const r = act('pukka', buildNightState(input(steps(null)), 0), target);
      return { r, before: buildNightState(input(steps(r)), 0), state: buildNightState(input(steps(r)), 1) };
    };

    it('Review Focus 3: a victim the Innkeeper keeps safe survives and is no longer poisoned', () => {
      const { r, before, state } = after([poison('gossip'), effect('gossip', 'safe', 'innkeeper', 'N3')], 'minstrel');
      expect(r).toMatchObject({ outcome: 'blocked', blockedBy: 'innkeeper', deaths: [] });
      expect(standingAt(before, 'gossip')).toEqual({ poisonedBy: 'pukka', worked: false });
      expect(standingAt(state, 'gossip')).toEqual({ poisonedBy: null, worked: true });
      expect(standingAt(state, 'minstrel')).toEqual({ poisonedBy: 'pukka', worked: false });
    });

    it('one who died is no longer poisoned either', () => {
      const { state } = after([poison('gossip')], 'minstrel');
      expect(state.seats.find(s => s.seatId === 'gossip')!.alive).toBe(false);
      expect(state.effects.map(e => e.seatId)).toEqual(['minstrel']);
    });

    it('a poison that waits is still there, and paused', () => {
      const { state } = after([poison('gossip'), effect('pukka', 'drunk')], 'minstrel');
      expect(state.effects.filter(e => e.sourceSeatId === 'pukka').map(e => [e.seatId, e.endsPhase])).toEqual([['gossip', 'N4']]);
      expect(standingAt(state, 'gossip').worked).toBe(true);
      expect(drunkAt(state, 'pukka')).toBe(true);
    });

    it('a dead Pukka’s victim is not poisoned and does not die', () => {
      const { r, before } = after([poison('gossip')], 'minstrel', dead(CAST, 'pukka'));
      expect(before.effects).toEqual([]);
      expect(died(r)).toEqual([]);
    });
  });
});

describe('the Shabaloth', () => {
  const CAST = circle('shabaloth', 'gossip', 'tealady', 'pacifist', 'fool', 'sailor', 'goon');
  const chose = (...targetSeatIds: string[]): Partial<NightState> => ({ lastNight: [{ seatId: 'shabaloth', actingAs: 'shabaloth', targetSeatIds }] });

  it('kills two players, in the order chosen', () => {
    const r = act('shabaloth', night(CAST), 'goon', 'tealady');
    expect(r).toMatchObject({ outcome: 'kill_succeeded', deaths: [kill('goon', 'shabaloth'), kill('tealady', 'shabaloth')], revivals: [], choices: [] });
  });

  it('the Tea Lady chosen second still saves her neighbour; chosen first she does not (wiki)', () => {
    expect(act('shabaloth', night(CAST), 'gossip', 'tealady')).toMatchObject({ outcome: 'kill_succeeded', blockedBy: 'tealady', deaths: [{ seatId: 'tealady' }] });
    expect(died(act('shabaloth', night(CAST), 'tealady', 'gossip'))).toEqual(['tealady', 'gossip']);
  });

  it('offers the players it chose last night who are dead now, at most one, and suggests nobody', () => {
    const seats = dead(CAST, 'gossip', 'fool', 'pacifist');
    const r = act('shabaloth', night(seats, [], chose('gossip', 'fool')), 'goon', 'sailor');
    expect(r.choices).toEqual([{ kind: 'may_revive', seatIds: ['gossip', 'fool'], atMost: 1 }]);
    expect(r.revivals).toEqual([]);
    expect(act('shabaloth', night(dead(CAST, 'gossip'), [], chose('gossip', 'fool')), 'goon', 'sailor').choices).toMatchObject([{ seatIds: ['gossip'] }]);
    expect(act('shabaloth', night(CAST, [], chose('gossip', 'fool')), 'goon', 'sailor').choices).toEqual([]);
  });

  it('only its own choices count', () => {
    const others = { lastNight: [{ seatId: 'sailor', actingAs: 'sailor', targetSeatIds: ['gossip'] }] };
    expect(act('shabaloth', night(dead(CAST, 'gossip'), [], others), 'goon', 'sailor').choices).toEqual([]);
  });

  it('can regurgitate a player even when that player is attacked again the same night', () => {
    const result = act('shabaloth', night(dead(CAST, 'gossip', 'fool', 'tealady'), [], chose('gossip', 'fool')), 'gossip', 'goon');
    expect(result.choices).toMatchObject([{ seatIds: ['gossip', 'fool'] }]);
    expect(result.revivalResults?.gossip).toMatchObject({ revivals: [{ seatId: 'gossip' }], deaths: [kill('gossip', 'shabaloth'), kill('goon', 'shabaloth')] });
  });

  it('exorcised (no choice reaches it) it may still bring someone back; drunk or poisoned not', () => {
    const state = night(dead(CAST, 'gossip'), [], chose('gossip', 'fool'));
    expect(act('shabaloth', state)).toMatchObject({ outcome: 'no_action', deaths: [], choices: [{ seatIds: ['gossip'] }] });
    expect(act('shabaloth', { ...state, effects: [effect('shabaloth', 'poisoned')] }, 'goon', 'sailor'))
      .toMatchObject({ outcome: 'poisoned_no_effect', deaths: [], choices: [] });
  });

  it('the Storyteller may bring back one of them, not two', () => {
    const suggestion = act('shabaloth', night(dead(CAST, 'gossip', 'fool'), [], chose('gossip', 'fool')), 'goon', 'sailor');
    const wanted = (...revivals: string[]): StepResult => ({ outcome: '', deaths: [], effects: [], roleChanges: [], infoFor: [], revivals });
    const back = (...who: string[]) => allowedResults(suggestion, wanted(...who)).map(r => r.revivals.map(v => v.seatId));
    expect(back()).toEqual([[]]);
    expect(back('fool')).toEqual([['fool']]);
    expect(back('gossip', 'fool')).toEqual([]);
  });
});

describe('the Po', () => {
  const CAST = circle('po', 'gossip', 'tealady', 'pacifist', 'fool', 'sailor', 'goon', 'minstrel');

  it('choosing nobody does nothing, poisoned or not', () => {
    expect(act('po', night(CAST))).toMatchObject({ outcome: 'no_action', deaths: [], effects: [] });
    expect(act('po', night(CAST, [effect('po', 'poisoned')]))).toMatchObject({ outcome: 'no_action', deaths: [] });
  });

  it('kills the one player it chose', () => {
    expect(act('po', night(CAST), 'goon')).toMatchObject({ outcome: 'kill_succeeded', deaths: [kill('goon', 'po')] });
  });

  it('with three players chosen, three die', () => {
    expect(act('po', night(CAST), 'goon', 'minstrel', 'tealady')).toMatchObject({
      outcome: 'kill_succeeded', deaths: ['goon', 'minstrel', 'tealady'].map(w => kill(w, 'po')),
    });
  });

  it('three chosen, some saved: the others die all the same', () => {
    const r = act('po', night(CAST), 'fool', 'sailor', 'goon');
    expect(r).toMatchObject({ outcome: 'kill_succeeded', blockedBy: 'fool', deaths: [{ seatId: 'goon' }] });
    expect(made(r)).toEqual([['fool', 'used', null]]);
  });

  it('poisoned or drunk kills nobody', () => {
    expect(act('po', night(CAST, [effect('po', 'poisoned')]), 'goon', 'minstrel', 'tealady')).toMatchObject({ outcome: 'poisoned_no_effect', deaths: [] });
  });
});
