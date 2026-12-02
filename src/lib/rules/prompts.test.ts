import { duskPromptFor, triggeredPromptFor, DECOY_PROMPT, type PlayerPrompt } from '@/lib/rules/prompts';
import type { NightSeat } from '@/lib/rules/nightChecklist';

const seat = (characterId: string, o: Partial<NightSeat> = {}): NightSeat =>
  ({ seatId: 'x', characterId, drunkShownCharacterId: null, aliveAtDusk: true, ...o });
const real = (title: string, o: Partial<PlayerPrompt> = {}): PlayerPrompt =>
  ({ count: 1, title, header: null, allowSelf: true, recordAs: 'night_action', ...o });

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
    expect(DECOY_PROMPT).toEqual({ count: 1, title: 'Pick the player you suspect most', header: null, allowSelf: false, recordAs: 'suspicion' });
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
