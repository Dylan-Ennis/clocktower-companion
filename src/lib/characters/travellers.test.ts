import { travellersFor, travellerType } from '@/lib/characters/travellers';

it('lists all 15 official Travellers, five per script, the current script first', () => {
  const list = travellersFor('bad-moon-rising');
  expect(list).toHaveLength(15);
  expect(new Set(list.map(t => t.id)).size).toBe(15);
  expect(list.slice(0, 5).map(t => t.name).sort()).toEqual(['Apprentice', 'Bishop', 'Judge', 'Matron', 'Voudon']);
  for (const s of ['trouble-brewing', 'bad-moon-rising', 'sects-and-violets']) expect(list.filter(t => t.scriptId === s)).toHaveLength(5);
  expect(list.every(t => t.ability.length > 0 && t.ability.length <= 500)).toBe(true);
});

it('returns null for an unknown Traveller', () => expect(travellerType('wayfarer')).toBeNull());
