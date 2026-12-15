import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InfoBox, isSaving } from './InfoBox';
import type { InfoDraft } from '@/lib/rules/info';
import type { NightRowCharacter, StView } from './types';

// The editors for the new kinds of info, rendered once on the server (no browser, so nothing is clicked).
const CAST: [string, 'townsfolk' | 'outsider' | 'minion' | 'demon', 'good' | 'evil'][] = [
  ['grandmother', 'townsfolk', 'good'], ['chambermaid', 'townsfolk', 'good'], ['sailor', 'townsfolk', 'good'], ['godfather', 'minion', 'evil'],
  ['lunatic', 'outsider', 'good'], ['goon', 'outsider', 'good'], ['pukka', 'demon', 'evil'],
];
const view = {
  seats: CAST.map(([c], i) => ({
    id: `s${i + 1}`, playerId: `p${i + 1}`, seatNumber: i + 1, displayName: `Player ${i + 1}`, released: true, currentCharacterId: c,
    drunkShownCharacterId: null, alignment: null, isAlive: true, ghostVoteUsed: false, revealedRole: true, undoableDeathId: null,
  })),
  characters: [...CAST.map(([id, team, defaultAlignment]) => ({ id, name: id[0].toUpperCase() + id.slice(1), team, defaultAlignment, abilityText: '' })),
    ...['monk', 'mayor', 'soldier'].map(id => ({ id, name: id[0].toUpperCase() + id.slice(1), team: 'townsfolk' as const, defaultAlignment: 'good' as const, abilityText: '' }))],
} as unknown as StView;

const html = (kind: string, seatId: string, suggestion: InfoDraft, sent: unknown = null) =>
  renderToStaticMarkup(createElement(InfoBox, {
    row: { seatId, realPrompt: false, submission: null, info: { kind, suggestion, sent, registrationPossible: false, note: null } } as unknown as NightRowCharacter,
    view, act: async () => undefined, post: async () => undefined,
  }));

describe('the new info editors', () => {
  it('the Godfather gets a tick box per character, the real list ticked, and the sentence', () => {
    const out = html('godfather', 's4', { type: 'characters', characterIds: ['lunatic', 'goon'] });
    expect(out).toContain('Characters');
    expect(out.match(/type="checkbox"/g)).toHaveLength(view.characters.length);
    expect(out.match(/checked=""/g)).toHaveLength(2);
    expect(out).toContain('The Outsiders in play: Lunatic, Goon.');
  });

  it('the Lunatic gets a player select per shown Minion and a character select per bluff', () => {
    const out = html('lunatic', 's5', { type: 'demon_info', minionSeatIds: ['s1', 's2'], bluffIds: ['monk', 'mayor', 'soldier'] });
    for (const label of ['Shown as Minion 1', 'Shown as Minion 2', 'Bluff 1', 'Bluff 2', 'Bluff 3']) expect(out).toContain(`aria-label="${label}"`);
    expect(out).toContain('Your Minions: Player 1, Player 2. Three characters not in play: Monk, Mayor, Soldier.');
  });

  it('the Grandmother chooses the player and the character', () => {
    const out = html('grandmother', 's1', { type: 'character', characterId: 'sailor', playerSeatId: 's3' });
    expect(out).toContain('aria-label="Player"');
    expect(out).toContain('aria-label="Character"');
    expect(out).toContain('Your grandchild is Player 3, the Sailor.');
    expect(out).not.toContain('>1. Player 1</option>');
  });

  it('the Chambermaid gets the number stepper, to 2', () => {
    const out = html('chambermaid', 's2', { type: 'number', number: 2 });
    expect(out).toContain('aria-label="More"');
    expect(out).toMatch(/aria-label="More"[^>]*disabled/);
    expect(out).toContain('2 of the 2 players you chose woke tonight because of their own ability.');
  });

  it('a list of players gets a tick box per seat', () => {
    const out = html('godfather', 's4', { type: 'players', playerSeatIds: ['s5'], characterId: 'lunatic' });
    expect(out.match(/type="checkbox"/g)).toHaveLength(view.seats.length);
    expect(out).toContain('Your Lunatic is Player 5.');
  });

  it("the Lunatic's selects leave out the Lunatic and the players already picked", () => {
    const out = html('lunatic', 's5', { type: 'demon_info', minionSeatIds: ['s1', 's2'], bluffIds: ['monk', 'mayor', 'soldier'] });
    const select = (label: string) => out.match(new RegExp(`<select[^>]*aria-label="${label}"[^>]*>(.*?)</select>`))![1];
    const options = (label: string) => [...select(label).matchAll(/value="(s\d)"/g)].map(m => m[1]);
    expect(options('Shown as Minion 1')).toEqual(['s1', 's3', 's4', 's6', 's7']);
    expect(options('Shown as Minion 2')).toEqual(['s2', 's3', 's4', 's6', 's7']);
    const bluffs = (label: string) => [...select(label).matchAll(/value="(\w+)"/g)].map(m => m[1]);
    expect(bluffs('Bluff 1')).toContain('monk');
    expect(bluffs('Bluff 1')).not.toContain('mayor');
    expect(bluffs('Bluff 1')).not.toContain('soldier');
  });

  it('what a player was told at Start shows as told, with nothing to change', () => {
    const sent = { infoType: 'demon_info', text: 'Your Minions: Player 1, Player 2.', truth: 'n_a', released: true, counted: false, draft: { type: 'demon_info' } };
    const out = html('lunatic', 's5', null as unknown as InfoDraft, sent);
    expect(out).toContain('Your Minions: Player 1, Player 2.');
    expect(out).toContain('Shown to them');
    expect(out).not.toContain('<select');
    expect(out).not.toContain('type="checkbox"');
  });

  it('a draft the server refused is not "Saving" for ever', () => {
    expect(isSaving({ touched: true, wanted: 'b', saved: 'a', refused: null })).toBe(true);
    expect(isSaving({ touched: true, wanted: 'b', saved: 'a', refused: 'b' })).toBe(false);
    expect(isSaving({ touched: true, wanted: 'c', saved: 'a', refused: 'b' })).toBe(true);
    expect(isSaving({ touched: false, wanted: 'b', saved: 'a', refused: null })).toBe(false);
  });
});
