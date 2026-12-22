import { scriptSheet } from '@/lib/characters/sheet';

describe('scriptSheet', () => {
  const sheet = scriptSheet('trouble-brewing');
  const row = (id: string) => sheet.flatMap(g => g.characters).find(c => c.id === id)!;

  it('groups the whole script by team, in a fixed order', () => {
    expect(sheet.map(g => g.label)).toEqual(['Townsfolk', 'Outsiders', 'Minions', 'Demon']);
    expect(sheet.map(g => g.characters.length)).toEqual([13, 4, 4, 1]);
    expect(sheet[0].characters[0].id).toBe('washerwoman');
  });

  it('gives each character its ability in our own words', () => {
    expect(row('empath').name).toBe('Empath');
    expect(row('empath').ability).toMatch(/neighbours are evil/);
  });

  it('says when each character wakes', () => {
    expect(row('empath').wakes).toBe('First night and each night');
    expect(row('washerwoman').wakes).toBe('First night');
    expect(row('monk').wakes).toBe('Each night after the first');
  });

  it('gives no wake label to characters that never wake on their own', () => {
    expect(row('saint').wakes).toBeNull();
    expect(row('virgin').wakes).toBeNull();
    expect(row('ravenkeeper').wakes).toBeNull(); // wakes only if killed at night
  });
});

describe('Sects & Violets script sheet', () => {
  const sheet = scriptSheet('sects-and-violets');
  const row = (id: string) => sheet.flatMap(g => g.characters).find(c => c.id === id)!;

  it('shows each Demon’s kill and its own defining ability', () => {
    const demons = sheet.find(group => group.team === 'demon')!.characters;
    expect(demons).toHaveLength(4);
    expect(new Set(demons.map(demon => demon.ability)).size).toBe(4);
    for (const demon of demons) expect(demon.ability).toMatch(/kill/i);
    expect(row('fanggu').ability).toMatch(/Outsider.*becomes an evil Fang Gu/);
    expect(row('nodashii').ability).toMatch(/Townsfolk on each side.*poisoned/);
    expect(row('vigormortis').ability).toMatch(/Minions.*retain their abilities/);
    expect(row('vortox').ability).toMatch(/false information.*without an execution/);
  });

  it('does not advertise a nightly wake for death-triggered receivers', () => {
    for (const id of ['sage', 'sweetheart', 'barber']) expect(row(id).wakes).toBeNull();
  });
});
