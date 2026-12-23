import { drawBag, drawShownCharacter, seededRng } from '@/lib/rules/draw';
import { poolNeeds, poolShortfall } from '@/lib/rules/pool';
import { charactersForScript } from '@/lib/characters';
import { distributionFor } from '@/lib/rules/setup';
import { getCharacter } from '@/lib/characters';

const teamCounts = (ids: string[]) => {
  const c = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  ids.forEach(id => { c[getCharacter(id).team as keyof typeof c]++; });
  return c;
};

describe('drawBag', () => {
  it.each([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])('%s players: counts follow the setup table', n => {
    for (let seed = 1; seed <= 50; seed++) {
      const bag = drawBag('trouble-brewing', n, seededRng(seed * 7919 + n));
      expect(bag).toHaveLength(n);
      expect(new Set(bag).size).toBe(n);
      expect(teamCounts(bag)).toEqual(distributionFor(n, { baronInPlay: bag.includes('baron') }));
    }
  });
  it('the Baron is drawn sometimes, and then adds two outsiders', () => {
    const withBaron = Array.from({ length: 200 }, (_, i) => drawBag('trouble-brewing', 7, seededRng(i + 1)))
      .filter(b => b.includes('baron'));
    expect(withBaron.length).toBeGreaterThan(0);
    withBaron.forEach(b => expect(teamCounts(b).outsider).toBe(2));
  });
  it.each([3, 4])('%s players: Townsfolk and exactly one Demon, no Minion', n => {
    for (let seed = 1; seed <= 50; seed++) {
      const bag = drawBag('trouble-brewing', n, seededRng(seed * 104729 + n));
      expect(bag).toHaveLength(n);
      expect(new Set(bag).size).toBe(n);
      expect(teamCounts(bag)).toEqual({ townsfolk: n - 1, outsider: 0, minion: 0, demon: 1 });
    }
  });
  it('is deterministic for a seed', () => {
    expect(drawBag('trouble-brewing', 9, seededRng(42))).toEqual(drawBag('trouble-brewing', 9, seededRng(42)));
  });
});

describe('drawBag from a chosen pool', () => {
  const draws = (n: number, pool: string[], times = 60) =>
    Array.from({ length: times }, (_, i) => drawBag('trouble-brewing', n, seededRng(i * 31 + 7), pool));

  it('exactly enough characters: deals those, in a random order', () => {
    const pool = ['chef', 'empath', 'monk', 'washerwoman', 'librarian', 'butler', 'poisoner', 'imp']; // 8 players: 5/1/1/1
    const bags = draws(8, pool);
    for (const bag of bags) expect([...bag].sort()).toEqual([...pool].sort());
    expect(new Set(bags.map(b => b.join())).size).toBeGreaterThan(1);
  });
  it('a larger pool: every character drawn is from it, and the counts are legal', () => {
    const pool = ['chef', 'empath', 'monk', 'washerwoman', 'librarian', 'slayer', 'mayor', 'butler', 'saint', 'recluse', 'drunk', 'poisoner', 'spy', 'baron', 'imp'];
    for (const bag of draws(9, pool)) {
      expect(bag).toHaveLength(9);
      expect(new Set(bag).size).toBe(9);
      for (const id of bag) expect(pool).toContain(id);
      expect(teamCounts(bag)).toEqual(distributionFor(9, { baronInPlay: bag.includes('baron') }));
    }
  });
  it('leaves the Baron out when the pool has too few Outsiders for him', () => {
    const pool = ['chef', 'empath', 'monk', 'washerwoman', 'librarian', 'slayer', 'poisoner', 'baron', 'imp']; // 7 players, no Outsider ticked
    for (const bag of draws(7, pool)) expect(bag).not.toContain('baron');
  });
  it('puts the Baron in when the pool only fits with him', () => {
    // 7 players without the Baron need 5 Townsfolk; only 3 are ticked, with 2 Outsiders.
    const pool = ['chef', 'empath', 'monk', 'butler', 'saint', 'poisoner', 'baron', 'imp'];
    for (const bag of draws(7, pool)) {
      expect(bag).toContain('baron');
      expect(teamCounts(bag)).toEqual({ townsfolk: 3, outsider: 2, minion: 1, demon: 1 });
    }
  });
  it('refuses a pool that cannot fill the game', () => {
    expect(() => drawBag('trouble-brewing', 7, seededRng(1), ['chef', 'empath', 'imp'])).toThrow();
  });
  it('ignores names that are not characters of the script', () => {
    const pool = ['chef', 'empath', 'monk', 'poisoner', 'imp', 'nobody'];
    for (const bag of draws(5, pool, 10)) expect([...bag].sort()).toEqual(['chef', 'empath', 'imp', 'monk', 'poisoner']);
  });
});

it('draws a Custom bag when two Minions from different scripts both change the Outsider count', () => {
  const roster = ['monk', 'artist', 'sailor', 'empath', 'tinker', 'butler', 'mutant', 'baron', 'godfather', 'imp'];
  expect(poolShortfall(charactersForScript('custom', roster), 10, roster)).toEqual([]);
  const bag = drawBag('custom', 10, seededRng(42), undefined, roster);
  expect(bag.slice().sort()).toEqual(roster.slice().sort());
  expect(teamCounts(bag)).toEqual({ townsfolk: 4, outsider: 3, minion: 2, demon: 1 });
});

describe('poolShortfall', () => {
  const all = charactersForScript('trouble-brewing');
  const short = (n: number, pool: string[]) => poolShortfall(all, n, pool);

  it('is empty for the whole script and for an exact legal set', () => {
    expect(short(7, all.map(c => c.id))).toEqual([]);
    expect(short(8, ['chef', 'empath', 'monk', 'washerwoman', 'librarian', 'butler', 'poisoner', 'imp'])).toEqual([]);
    expect(short(3, ['chef', 'empath', 'imp'])).toEqual([]);
  });
  it('says which kinds are short, with how many are needed and ticked', () => {
    expect(short(7, ['chef', 'empath', 'poisoner'])).toEqual([
      'Tick at least 5 Townsfolk (2 ticked)',
      'Tick the Demon',
    ]);
    expect(short(9, ['chef', 'empath', 'monk', 'washerwoman', 'librarian', 'butler', 'poisoner', 'imp'])).toEqual([
      'Tick at least 2 Outsiders (1 ticked)',
    ]);
    expect(short(13, ['chef', 'empath', 'monk', 'washerwoman', 'librarian', 'slayer', 'mayor', 'virgin', 'soldier', 'poisoner', 'spy', 'imp'])).toEqual([
      'Tick at least 3 Minions (2 ticked)',
    ]);
  });
  it('counts for the Baron when he is the only Minion ticked', () => {
    // 7 players with the Baron: 3 Townsfolk and 2 Outsiders.
    expect(short(7, ['chef', 'empath', 'monk', 'washerwoman', 'librarian', 'baron', 'imp'])).toEqual([
      'Tick at least 2 Outsiders, as the Baron will be in play (0 ticked)',
    ]);
  });
  it('uses the usual counts when an optional Baron does not make a short pool playable', () => {
    const pool = all.filter(character => character.team !== 'townsfolk').map(character => character.id);
    expect(short(5, pool)).toEqual(['Tick at least 3 Townsfolk (0 ticked)']);
  });
  it('is fine when the pool fits only with the Baron', () => {
    expect(short(7, ['chef', 'empath', 'monk', 'butler', 'saint', 'poisoner', 'baron', 'imp'])).toEqual([]);
  });
});

describe('poolNeeds: the counts the draw goes by, for the checklist', () => {
  const all = charactersForScript('trouble-brewing');
  const needs = (n: number, pool: string[]) => poolNeeds(all, n, pool);
  it('is the usual counts when the pool fits without the Baron', () => {
    expect(needs(7, all.map(c => c.id))).toEqual({ townsfolk: 5, outsider: 0, minion: 1, demon: 1 });
  });
  it("is the Baron's counts when the pool fits only with him", () => {
    expect(needs(7, ['chef', 'empath', 'monk', 'butler', 'saint', 'poisoner', 'baron', 'imp'])).toEqual({ townsfolk: 3, outsider: 2, minion: 1, demon: 1 });
  });
  it("is the Baron's counts when he is the only Minion ticked, even if the pool is short", () => {
    expect(needs(7, ['chef', 'baron', 'imp'])).toEqual({ townsfolk: 3, outsider: 2, minion: 1, demon: 1 });
  });
  it('is the usual counts for a short pool the Baron cannot rescue', () => {
    expect(needs(7, ['chef', 'poisoner', 'baron'])).toEqual({ townsfolk: 5, outsider: 0, minion: 1, demon: 1 });
  });
});

describe('3- and 4-player practice games: the Baron is never required', () => {
  const all = charactersForScript('trouble-brewing');
  it('poolNeeds keeps the usual small-game counts with the Baron ticked', () => {
    expect(poolNeeds(all, 3, ['chef', 'empath', 'baron', 'imp'])).toEqual({ townsfolk: 2, outsider: 0, minion: 0, demon: 1 });
  });
  it('poolShortfall never names the Baron', () => {
    const short = poolShortfall(all, 3, ['chef', 'baron', 'imp']);
    expect(short).toEqual(['Tick at least 2 Townsfolk (1 ticked)']);
    expect(short.join(' ')).not.toMatch(/Baron/);
  });
  it('drawBag at 4 players with the Baron ticked never deals him', () => {
    const pool = ['chef', 'empath', 'monk', 'washerwoman', 'butler', 'saint', 'baron', 'imp'];
    for (let seed = 1; seed <= 60; seed++) {
      const bag = drawBag('trouble-brewing', 4, seededRng(seed), pool);
      expect(bag).not.toContain('baron');
      expect(teamCounts(bag)).toEqual({ townsfolk: 3, outsider: 0, minion: 0, demon: 1 });
    }
  });
});

describe('Bad Moon Rising draws', () => {
  const script = 'bad-moon-rising';
  const townsfolk = ['grandmother', 'sailor', 'chambermaid', 'innkeeper', 'fool', 'gossip'];
  const sevenPool = [...townsfolk.slice(0, 4), 'lunatic', 'godfather', 'zombuul'];

  it.each([0, 0.99])('draws only the +1 Godfather shift at seven players (random value %s)', random => {
    expect(drawBag(script, 7, () => random, sevenPool).sort()).toEqual([...sevenPool].sort());
  });

  it.each([[0, 3], [0.99, 1]])('lets the injected RNG choose the Godfather shift at nine players (%s)', (random, outsiders) => {
    const pool = [...townsfolk, 'lunatic', 'goon', 'tinker', 'godfather', 'pukka'];
    const bag = drawBag(script, 9, () => random, pool);
    expect(bag).toHaveLength(9);
    expect(teamCounts(bag).outsider).toBe(outsiders);
  });

  it('uses the only Godfather shift the ticked pool can fill at nine players', () => {
    const pool = [...townsfolk, 'tinker', 'godfather', 'pukka'];
    expect(drawBag(script, 9, () => 0, pool).sort()).toEqual([...pool].sort());
  });

  it('suggests the closer legal Godfather count when a forced pool is short', () => {
    const pool = [...townsfolk, 'godfather', 'pukka'];
    expect(poolShortfall(charactersForScript(script), 9, pool)).toEqual([
      'Tick at least 1 Outsider, as the Godfather will be in play (0 ticked)',
    ]);
  });

  it('uses the injected RNG to pick the Lunatic’s shown Demon, including the real one', () => {
    const bag = drawBag(script, 7, () => 0, sevenPool);
    expect(drawShownCharacter(script, bag, () => 0)).toBe('zombuul');
    expect(drawShownCharacter(script, bag, () => 0.99)).toBe('po');
  });

  it('draws an out-of-play Townsfolk from the script when the Drunk is drawn', () => {
    const script = 'trouble-brewing';
    const pool = ['chef', 'empath', 'monk', 'drunk', 'saint', 'baron', 'imp'];
    const bag = drawBag(script, 7, () => 0, pool);
    const shown = drawShownCharacter(script, bag, () => 0);
    expect(charactersForScript(script).find(c => c.id === shown)?.team).toBe('townsfolk');
    expect(bag).not.toContain(shown);
  });
});
