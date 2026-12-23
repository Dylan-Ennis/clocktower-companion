import { exileNeeded } from '@/lib/rules/exile';

it.each([[5, 3], [6, 3], [8, 4], [9, 5], [16, 8]])('with %i players an exile needs %i', (players, needed) => {
  expect(exileNeeded(players)).toBe(needed);
});
