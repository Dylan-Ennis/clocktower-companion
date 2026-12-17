import { getCharacter, registerScriptFile } from '@/lib/characters';
import { executionResult } from './execution';
import { sourceNeeds } from './state';
import type { ActiveEffect, EffectKind, SeatState } from './types';

const judge = (seats: SeatState[], seatId: string, effects: ActiveEffect[] = [], survives?: boolean) =>
  executionResult(seats, seatId, effects, 'D3', survives);

const seat = (characterId: string, i: number): SeatState => ({
  seatId: characterId, seatNumber: i + 1, characterId, shownCharacterId: null,
  alignment: getCharacter(characterId).defaultAlignment, aliveAtDusk: true, alive: true,
});
const circle = (...cast: string[]) => cast.map(seat);
const dead = (seats: SeatState[], seatId: string) => seats.map(s => s.seatId === seatId ? { ...s, alive: false } : s);
const effect = (seatId: string, kind: EffectKind, source: string | null = null): ActiveEffect =>
  ({ seatId, effect: kind, sourceSeatId: source, sourceCharacterId: source, ...sourceNeeds(source, kind) });

it('a healthy Sailor survives an execution', () => {
  expect(judge(circle('sailor', 'po'), 'sailor')).toMatchObject({ dies: false, blockedBy: 'sailor', needsChoice: null });
});

it('the Pacifist offers a choice for a player the Tea Lady also protects', () => {
  const seats = circle('gossip', 'tealady', 'pacifist', 'po');
  expect(judge(seats, 'gossip')).toMatchObject({ dies: false, blockedBy: 'tealady', needsChoice: 'survives' });
  expect(judge(seats, 'gossip', [], false)).toMatchObject({ dies: false, blockedBy: 'tealady' });
  expect(judge(seats, 'gossip', [], true)).toMatchObject({ dies: false, blockedBy: 'pacifist' });
});

it('the Devil’s Advocate’s protection prevents death by execution', () => {
  const seats = circle('devilsadvocate', 'minstrel', 'gossip', 'po');
  expect(judge(seats, 'gossip', [effect('gossip', 'protected', 'devilsadvocate')]))
    .toMatchObject({ dies: false, blockedBy: 'devilsadvocate' });
});

it('the Devil’s Advocate drunk from a Minstrel does not protect anyone', () => {
  const seats = circle('devilsadvocate', 'minstrel', 'gossip', 'po');
  expect(judge(seats, 'gossip', [
    effect('gossip', 'protected', 'devilsadvocate'),
    effect('devilsadvocate', 'drunk', 'minstrel'),
  ])).toMatchObject({ dies: true, blockedBy: null });
});

it('a healthy Pacifist gives the Storyteller a choice about good players', () => {
  const seats = circle('pacifist', 'gossip', 'assassin', 'po');
  expect(judge(seats, 'gossip')).toMatchObject({ dies: true, needsChoice: 'survives' });
  expect(judge(seats, 'assassin')).toMatchObject({ dies: true, needsChoice: null });
});

it('the Pacifist offers no choice for an executed player who is already dead', () => {
  const seats = dead(circle('pacifist', 'gossip', 'po'), 'gossip');
  expect(judge(seats, 'gossip')).toMatchObject({ dies: false, needsChoice: null, blockedBy: null });
});

it('an impaired or dead Pacifist gives no choice', () => {
  const seats = circle('pacifist', 'gossip', 'po');
  expect(judge(seats, 'gossip', [effect('pacifist', 'poisoned')]).needsChoice).toBeNull();
  expect(judge(dead(seats, 'pacifist'), 'gossip').needsChoice).toBeNull();
});

it('the Pacifist can save the Fool without spending the Fool’s ability', () => {
  const seats = circle('pacifist', 'fool', 'po');
  expect(judge(seats, 'fool', [], true)).toMatchObject({ dies: false, blockedBy: 'pacifist', effects: [] });
  expect(judge(seats, 'fool', [], false)).toMatchObject({
    dies: false, blockedBy: 'fool', effects: [{ seatId: 'fool', effect: 'used' }],
  });
});

it('a Minion dying by execution makes the other non-Traveller players drunk through tomorrow', () => {
  const traveller = { ...getCharacter('gossip'), id: 'execution-test-traveller', team: 'traveller' } as const;
  registerScriptFile({
    script: {
      id: 'execution-test-script', name: 'Test script', isOfficial: false, playable: false,
      characterIds: [traveller.id], firstNight: [], otherNights: [],
    },
    characters: [traveller],
  });
  const seats = dead(circle('minstrel', 'assassin', 'gossip', 'po', traveller.id), 'gossip');
  expect(judge(seats, 'assassin')).toMatchObject({
    dies: true,
    effects: ['assassin', 'gossip', 'po'].map(seatId => ({
      seatId, effect: 'drunk', endsPhase: 'D4', sourceSeatId: 'minstrel', sourceCharacterId: 'minstrel',
    })),
  });
});

it('a dead or protected Minion does not trigger the Minstrel', () => {
  const seats = circle('minstrel', 'devilsadvocate', 'assassin', 'po');
  expect(judge(dead(seats, 'assassin'), 'assassin')).toMatchObject({ dies: false, effects: [] });
  expect(judge(seats, 'assassin', [effect('assassin', 'protected', 'devilsadvocate')]))
    .toMatchObject({ dies: false, effects: [] });
});

it('a living, healthy Mastermind extends a game when the Demon is executed and dies', () => {
  const seats = circle('mastermind', 'gossip', 'po');
  expect(judge(seats, 'po')).toMatchObject({ dies: true, extraDay: true });
  expect(judge(dead(seats, 'mastermind'), 'po').extraDay).toBe(false);
  expect(judge(seats, 'po', [effect('mastermind', 'poisoned')]).extraDay).toBe(false);
});

it('the Mastermind does not trigger if another Demon would keep the game going', () => {
  const seats = circle('mastermind', 'gossip', 'po', 'pukka');
  expect(judge(seats, 'po')).toMatchObject({ dies: true, extraDay: false });
});

it('executing a Zombuul twice extends the game only on its second, real death', () => {
  const seats = circle('mastermind', 'gossip', 'zombuul');
  const first = judge(seats, 'zombuul');
  expect(first).toMatchObject({ dies: true, extraDay: false });
  expect(first.effects.map(e => e.effect)).toEqual(['appears_dead', 'used']);
  const second = judge(seats, 'zombuul', first.effects);
  expect(second).toMatchObject({ dies: true, extraDay: true });
  expect(second.effects.some(e => e.seatId === 'zombuul')).toBe(false);
});
