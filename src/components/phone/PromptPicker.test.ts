import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { charactersToList, PromptPicker, type PromptView } from './PromptPicker';

const SCRIPT = [{ id: 'a', name: 'Sailor' }, { id: 'b', name: 'Pukka' }, { id: 'c', name: 'Po' }];

describe('the character list', () => {
  const names = (search: string, chosen: string | null) => charactersToList(SCRIPT, search, chosen).map(c => c.name);
  it('shows the names that fit the search', () => {
    expect(names('', null)).toEqual(['Sailor', 'Pukka', 'Po']);
    expect(names(' PO ', null)).toEqual(['Po']);
    expect(names('imp', null)).toEqual([]);
  });
  it('keeps the chosen character in sight whatever is searched for, since Confirm would send it', () => {
    expect(names('po', 'a')).toEqual(['Sailor', 'Po']);
    expect(names('imp', 'b')).toEqual(['Pukka']);
  });
});

describe('who can be tapped', () => {
  const players = ['Ann', 'Bo', 'Cy', 'Di'].map((displayName, i) => ({ seatId: `s${i}`, displayName, seatNumber: i + 1, alive: i !== 2, isYou: i === 0 }));
  const open = (o: Partial<PromptView>) => {
    const prompt: PromptView = {
      promptId: 'p', title: 'Choose', header: null, count: 1, optional: false, chooseCharacter: false, targets: 'any', notSeatIds: [], allowSelf: true, players, ...o,
    };
    const html = renderToStaticMarkup(createElement(PromptPicker, { prompt, busy: false, onSubmit: () => {} }));
    const list = html.slice(html.indexOf('<ul'), html.indexOf('</ul>'));
    return list.split('<li').slice(1).flatMap((li, i) => (li.includes('disabled=""') ? [] : [players[i].displayName]));
  };
  it.each([
    [{}, ['Ann', 'Bo', 'Cy', 'Di']],
    [{ allowSelf: false }, ['Bo', 'Cy', 'Di']],
    [{ targets: 'alive' }, ['Ann', 'Bo', 'Di']],
    [{ targets: 'dead' }, ['Cy']],
    [{ notSeatIds: ['s1'] }, ['Ann', 'Cy', 'Di']],
  ] as [Partial<PromptView>, string[]][])('%j', (o, who) => {
    expect(open(o)).toEqual(who);
  });
});
