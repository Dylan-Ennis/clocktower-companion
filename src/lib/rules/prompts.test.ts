import { getCharacter } from '@/lib/characters';
import { duskPromptFor, triggeredPromptFor, DECOY_PROMPT, type PlayerPrompt } from '@/lib/rules/prompts';
import type { NightSeat } from '@/lib/rules/nightChecklist';

const seat = (characterId: string, o: Partial<NightSeat> = {}): NightSeat =>
  ({ seatId: 'x', characterId, drunkShownCharacterId: null, aliveAtDusk: true, ...o });
const real = (title: string, o: Partial<PlayerPrompt> = {}): PlayerPrompt =>
  ({ count: 1, optional: false, chooseCharacter: false, targets: 'any', notSeatIds: [], title, header: null, allowSelf: true, recordAs: 'night_action', ...o });

describe('duskPromptFor', () => {
  it('Poisoner every night', () => {
    expect(duskPromptFor(seat('poisoner'), 1, null)).toEqual(real('Choose a player to poison'));
    expect(duskPromptFor(seat('poisoner'), 2, null)).toEqual(real('Choose a player to poison'));
  });
  it('Monk and Imp only after night 1', () => {
    expect(duskPromptFor(seat('monk'), 1, null)).toEqual(DECOY_PROMPT);
    expect(duskPromptFor(seat('monk'), 2, null)).toEqual(real('Choose a player to protect', { allowSelf: false }));
    expect(duskPromptFor(seat('imp'), 1, null)).toEqual(DECOY_PROMPT);
    expect(duskPromptFor(seat('imp'), 2, null)).toEqual(real('Choose a player to kill'));
  });
  it('Butler and Fortune Teller', () => {
    expect(duskPromptFor(seat('butler'), 1, null)).toEqual(real('Choose your Master', { allowSelf: false }));
    expect(duskPromptFor(seat('fortuneteller'), 3, null)).toEqual(real('Choose two players', { count: 2 }));
  });
  it.each(['empath', 'chef', 'spy', 'soldier', 'virgin', 'ravenkeeper', 'scarletwoman', 'undertaker'])('%s gets the decoy', id => {
    expect(duskPromptFor(seat(id), 2, null)).toEqual(DECOY_PROMPT);
  });
  it('Drunk uses the shown character', () => {
    expect(duskPromptFor(seat('drunk', { drunkShownCharacterId: 'monk' }), 2, null)).toEqual(real('Choose a player to protect', { allowSelf: false }));
    expect(duskPromptFor(seat('drunk', { drunkShownCharacterId: 'empath' }), 2, null)).toEqual(DECOY_PROMPT);
  });
  it('dead players get the decoy', () => {
    expect(duskPromptFor(seat('imp', { aliveAtDusk: false }), 2, null)).toEqual(DECOY_PROMPT);
  });
  it('Scarlet Woman who became the Imp today', () => {
    expect(duskPromptFor(seat('imp'), 2, 'x')).toEqual(real('Choose a player to kill', { header: 'You are now the Imp' }));
  });
  it('decoy copy is fixed', () => {
    expect(DECOY_PROMPT).toEqual({
      count: 1, optional: false, chooseCharacter: false, targets: 'any', notSeatIds: [],
      title: 'Pick the player you suspect most', header: null, allowSelf: false, recordAs: 'suspicion',
    });
  });
});

describe('the form each kind of choice asks for', () => {
  it.each([
    ['sailor', { count: 1, targets: 'alive' }],
    ['innkeeper', { count: 2 }],
    ['chambermaid', { count: 2, targets: 'alive', allowSelf: false }],
    ['exorcist', { count: 1 }],
    ['gambler', { count: 1, chooseCharacter: true }],
    ['courtier', { count: 0, chooseCharacter: true, optional: true }],
    ['professor', { count: 1, targets: 'dead', optional: true, allowSelf: false }],
    ['assassin', { count: 1, optional: true }],
    ['devilsadvocate', { count: 1, targets: 'alive' }],
    ['po', { count: 1, optional: true }],
  ] as [string, Partial<PlayerPrompt>][])('%s', (id, shape) => {
    expect(duskPromptFor(seat(id), 2, null)).toEqual(real(getCharacter(id).promptTitle!, shape));
  });
});

describe('too few players to choose from (ruling B6)', () => {
  const table = (...alive: boolean[]): NightSeat[] =>
    alive.map((a, i) => seat(i === 0 ? 'chambermaid' : 'fool', { seatId: `s${i}`, aliveAtDusk: a }));
  const ask = (characterId: string, seats: NightSeat[]) =>
    duskPromptFor({ ...seats[0], characterId }, 2, null, { seats, lastNight: null, lastActed: null, used: false });

  it('two others must be alive for the Chambermaid', () => {
    expect(ask('chambermaid', table(true, true, true, false)).recordAs).toBe('night_action');
    expect(ask('chambermaid', table(true, true, false, false))).toEqual(DECOY_PROMPT);
  });
  it('someone must be dead for the Professor', () => {
    expect(ask('professor', table(true, true, false)).recordAs).toBe('night_action');
    expect(ask('professor', table(true, true, true))).toEqual(DECOY_PROMPT);
  });
  it('last night’s target does not count', () => {
    const seats = table(true, true, false);
    const lastNight = { targetSeatIds: ['s1'], characterId: null, choseNobody: false };
    expect(duskPromptFor({ ...seats[0], characterId: 'devilsadvocate' }, 2, null, { seats, lastNight, lastActed: lastNight, used: false }).recordAs).toBe('night_action'); // themself
    expect(duskPromptFor({ ...seats[0], characterId: 'devilsadvocate' }, 2, null, { seats: [seats[0]], lastNight: { ...lastNight, targetSeatIds: ['s0'] }, lastActed: null, used: false }))
      .toEqual(DECOY_PROMPT);
  });
  it('a prompt for a character alone needs nobody', () => {
    expect(ask('courtier', table(true)).recordAs).toBe('night_action');
  });
});

describe('triggeredPromptFor', () => {
  it('Ravenkeeper', () => {
    expect(triggeredPromptFor('ravenkeeper')).toEqual(real('You died tonight. Choose a player to learn their character.'));
  });
  it('non-triggered characters throw', () => {
    expect(() => triggeredPromptFor('imp')).toThrow();
  });
});
