import { getScript, charactersForScript, getCharacter } from '@/lib/characters';

const script = getScript('trouble-brewing');
const chars = charactersForScript('trouble-brewing');
const byOrder = (key: 'firstNightOrder' | 'otherNightOrder') =>
  chars.filter(c => c[key] !== null).sort((a, b) => a[key]! - b[key]!).map(c => c.id);

describe('Trouble Brewing data', () => {
  it('has the 22 official ids', () => {
    expect(script.characterIds).toEqual(['washerwoman', 'librarian', 'investigator', 'chef', 'empath',
      'fortuneteller', 'undertaker', 'monk', 'ravenkeeper', 'virgin', 'slayer', 'soldier', 'mayor',
      'butler', 'drunk', 'recluse', 'saint', 'poisoner', 'spy', 'scarletwoman', 'baron', 'imp']);
  });
  it('splits 13/4/4/1 with matching alignments', () => {
    const count = (t: string) => chars.filter(c => c.team === t).length;
    expect([count('townsfolk'), count('outsider'), count('minion'), count('demon')]).toEqual([13, 4, 4, 1]);
    chars.forEach(c => expect(c.defaultAlignment).toBe(['minion', 'demon'].includes(c.team) ? 'evil' : 'good'));
  });
  it('first night order matches the official sheet', () => {
    expect(byOrder('firstNightOrder')).toEqual(['poisoner', 'washerwoman', 'librarian', 'investigator',
      'chef', 'empath', 'fortuneteller', 'butler', 'spy']);
  });
  it('other night order matches the official sheet', () => {
    expect(byOrder('otherNightOrder')).toEqual(['poisoner', 'monk', 'scarletwoman', 'imp', 'ravenkeeper',
      'empath', 'fortuneteller', 'undertaker', 'butler', 'spy']);
  });
  it('special steps', () => {
    expect(script.firstNight).toEqual([
      { kind: 'dusk', order: 1, minPlayers: null }, { kind: 'minion_info', order: 2, minPlayers: 7 },
      { kind: 'demon_info', order: 3, minPlayers: 7 }, { kind: 'dawn', order: 13, minPlayers: null }]);
    expect(script.otherNights).toEqual([
      { kind: 'dusk', order: 1, minPlayers: null }, { kind: 'dawn', order: 12, minPlayers: null }]);
  });
  it('action types', () => {
    expect(Object.fromEntries(chars.map(c => [c.id, c.actionType]))).toEqual({
      washerwoman: 'info_only', librarian: 'info_only', investigator: 'info_only', chef: 'info_only',
      empath: 'info_only', fortuneteller: 'choose_two_players', undertaker: 'info_only',
      monk: 'choose_one_player', ravenkeeper: 'on_death', virgin: 'day_ability', slayer: 'day_ability',
      soldier: 'none', mayor: 'none', butler: 'choose_one_player', drunk: 'none', recluse: 'none',
      saint: 'none', poisoner: 'choose_one_player', spy: 'see_grimoire', scarletwoman: 'none',
      baron: 'none', imp: 'choose_one_player' });
  });
  it('only the Ravenkeeper is triggered', () => {
    expect(chars.filter(c => c.wake === 'triggered').map(c => [c.id, c.trigger])).toEqual([['ravenkeeper', 'died_tonight']]);
    chars.filter(c => c.id !== 'ravenkeeper').forEach(c => expect(c.trigger).toBeNull());
  });
  it('choosers have prompt titles; Butler and Monk cannot pick themselves', () => {
    chars.filter(c => c.actionType.startsWith('choose_') || c.actionType === 'on_death')
      .forEach(c => expect(c.promptTitle).toBeTruthy());
    expect(getCharacter('butler').canTargetSelf).toBe(false);
    expect(getCharacter('monk').canTargetSelf).toBe(false);
    expect(getCharacter('imp').canTargetSelf).toBe(true);
  });
  it('ability summaries are short and present', () => {
    chars.forEach(c => {
      expect(c.abilityText.length).toBeGreaterThan(0);
      expect(c.abilityText.length).toBeLessThanOrEqual(200);
    });
  });
  it('unknown id throws', () => {
    expect(() => getCharacter('nope')).toThrow('Unknown character: nope');
  });
});
