import { readFileSync } from 'node:fs';
import { buildSeedSql } from '@/lib/db/seedSql';
import { getScript, charactersForScript, getCharacter, playableScriptIds } from '@/lib/characters';

const script = getScript('bad-moon-rising');
const chars = charactersForScript('bad-moon-rising');
const byOrder = (key: 'firstNightOrder' | 'otherNightOrder') =>
  chars.filter(c => c[key] !== null).sort((a, b) => a[key]! - b[key]!).map(c => c.id);

describe('Bad Moon Rising data', () => {
  it('has the 25 characters, split 13/4/4/4', () => {
    expect(chars).toHaveLength(25);
    const count = (t: string) => chars.filter(c => c.team === t).length;
    expect([count('townsfolk'), count('outsider'), count('minion'), count('demon')]).toEqual([13, 4, 4, 4]);
    chars.forEach(c => {
      expect(c.edition).toBe('bmr');
      expect(c.defaultAlignment).toBe(['minion', 'demon'].includes(c.team) ? 'evil' : 'good');
    });
  });
  it('is hidden: not playable unless the ALLOW flag is set', () => {
    expect(script.playable).toBe(false);
    expect(playableScriptIds(false)).not.toContain('bad-moon-rising');
    expect(playableScriptIds(true)).toContain('bad-moon-rising');
  });
  it('first night order matches the official night sheet', () => {
    expect(byOrder('firstNightOrder')).toEqual(['lunatic', 'sailor', 'courtier', 'godfather', 'devilsadvocate',
      'pukka', 'grandmother', 'chambermaid']);
    expect(getCharacter('lunatic').firstNightOrder).toBe(3);
    expect(getCharacter('chambermaid').firstNightOrder).toBe(11);
  });
  it('other night order matches the official night sheet', () => {
    expect(byOrder('otherNightOrder')).toEqual(['sailor', 'courtier', 'innkeeper', 'gambler', 'devilsadvocate',
      'lunatic', 'exorcist', 'zombuul', 'pukka', 'shabaloth', 'po', 'assassin', 'godfather', 'gossip',
      'professor', 'tinker', 'moonchild', 'grandmother', 'chambermaid']);
  });
  it('special steps sit between the characters as on the sheet', () => {
    expect(script.firstNight).toEqual([
      { kind: 'dusk', order: 1, minPlayers: null }, { kind: 'minion_info', order: 2, minPlayers: 7 },
      { kind: 'demon_info', order: 4, minPlayers: 7 }, { kind: 'dawn', order: 12, minPlayers: null }]);
    expect(script.otherNights).toEqual([
      { kind: 'dusk', order: 1, minPlayers: null }, { kind: 'dawn', order: 21, minPlayers: null }]);
  });
  it('characters without a night order are the passive and day ones', () => {
    const none = chars.filter(c => c.firstNightOrder === null && c.otherNightOrder === null).map(c => c.id);
    expect(none.sort()).toEqual(['fool', 'goon', 'mastermind', 'minstrel', 'pacifist', 'tealady']);
  });
  it('action types', () => {
    expect(Object.fromEntries(chars.map(c => [c.id, c.actionType]))).toEqual({
      grandmother: 'info_only', sailor: 'choose_one_player', chambermaid: 'choose_two_players',
      exorcist: 'choose_one_player', innkeeper: 'choose_two_players', gambler: 'choose_player_and_character',
      gossip: 'day_ability', courtier: 'choose_character', professor: 'choose_one_player', minstrel: 'none',
      tealady: 'none', pacifist: 'none', fool: 'none', goon: 'none', lunatic: 'none', tinker: 'none',
      moonchild: 'none', godfather: 'choose_one_player', devilsadvocate: 'choose_one_player',
      assassin: 'choose_one_player', mastermind: 'none', zombuul: 'choose_one_player',
      pukka: 'choose_one_player', shabaloth: 'choose_two_players', po: 'choose_one_player' });
  });
  it('every choosing character has a prompt title', () => {
    chars.filter(c => c.actionType.startsWith('choose_')).forEach(c => expect(c.promptTitle, c.id).toBeTruthy());
  });
  it('nobody is triggered; every character wakes at dusk', () => {
    chars.forEach(c => { expect(c.wake).toBe('dusk'); expect(c.trigger).toBeNull(); });
  });
  it('prompt targets: alive, dead or the default', () => {
    const targets = Object.fromEntries(chars.filter(c => c.promptTargets).map(c => [c.id, c.promptTargets]));
    expect(targets).toEqual({ sailor: 'alive', chambermaid: 'alive', devilsadvocate: 'alive', professor: 'dead' });
  });
  it('optional prompts and self-targeting', () => {
    expect(chars.filter(c => c.promptOptional).map(c => c.id).sort()).toEqual(['assassin', 'courtier', 'po', 'professor']);
    expect(chars.filter(c => !c.canTargetSelf).map(c => c.id).sort()).toEqual(['chambermaid', 'professor']);
  });
  it('ability summaries and hints are present and short', () => {
    chars.forEach(c => {
      expect(c.abilityText.length, c.id).toBeGreaterThan(0);
      expect(c.abilityText.length, c.id).toBeLessThanOrEqual(200);
      expect(c.hints.length, c.id).toBeGreaterThan(0);
    });
  });
  it('lists every character once', () => {
    expect(script.characterIds).toHaveLength(25);
    expect(new Set(script.characterIds).size).toBe(25);
  });
  it('the original seed migration matches the initial data and excludes JSON-only fields', () => {
    // The Sailor's wording was updated in a later migration.
    const initial = chars.map(c => c.id === 'sailor'
      ? { ...c, abilityText: c.abilityText.replace('cannot die.', 'cannot be killed.') }
      : c);
    const out = buildSeedSql(script, initial);
    expect(readFileSync('supabase/migrations/20261214000002_seed_bad_moon_rising.sql', 'utf8')).toBe(out);
    expect(out).not.toMatch(/promptTargets|promptOptional|playable/);
  });
});
