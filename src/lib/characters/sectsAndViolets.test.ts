import { readFileSync } from 'node:fs';
import { charactersForScript, getScript } from '@/lib/characters';
import { buildSeedSql } from '@/lib/db/seedSql';
import { drawBag, seededRng } from '@/lib/rules/draw';
import { poolNeeds, poolShortfall } from '@/lib/rules/pool';
import { validateSetup } from '@/lib/rules/validateSetup';

const SCRIPT = 'sects-and-violets';
const townsfolk = ['clockmaker', 'dreamer', 'snakecharmer', 'mathematician', 'flowergirl', 'towncrier', 'oracle'];

describe('Sects & Violets script', () => {
  it('registers the script and generates its production seed', () => {
    const script = getScript(SCRIPT);
    const characters = charactersForScript(SCRIPT);
    expect(script.name).toBe('Sects & Violets');
    expect(['townsfolk', 'outsider', 'minion', 'demon'].map(team => characters.filter(c => c.team === team).length)).toEqual([13, 4, 4, 4]);
    expect(characters.every(c => c.edition === 'snv')).toBe(true);
    expect(readFileSync('supabase/migrations/20261221000001_seed_sects_and_violets.sql', 'utf8')).toBe(buildSeedSql(script, characters));
  });

  it('draws a legal bag when the ticked pool only fits the Fang Gu shift', () => {
    const pool = [...townsfolk.slice(0, 4), 'barber', 'witch', 'fanggu'];
    const characters = charactersForScript(SCRIPT);
    expect(poolShortfall(characters, 7, pool)).toEqual([]);
    expect(poolNeeds(characters, 7, pool)).toEqual({ townsfolk: 4, outsider: 1, minion: 1, demon: 1 });
    expect(drawBag(SCRIPT, 7, seededRng(11), pool).sort()).toEqual([...pool].sort());
  });

  it('never deals a Demon whose outsider shift cannot fill the chosen pool', () => {
    const pool = [...townsfolk.slice(0, 5), 'witch', 'fanggu', 'nodashii'];
    for (let seed = 1; seed <= 24; seed++) {
      expect(drawBag(SCRIPT, 7, seededRng(seed), pool)).toContain('nodashii');
    }
  });

  it.each([
    [7, [...townsfolk.slice(0, 5), 'witch', 'vigormortis']],
    [9, [...townsfolk.slice(0, 6), 'barber', 'witch', 'vigormortis']],
    [9, [...townsfolk.slice(0, 4), 'barber', 'klutz', 'mutant', 'witch', 'fanggu']],
  ] as const)('draws and validates the actual Outsider count for %i players', (count, cast) => {
    const bag = drawBag(SCRIPT, count, seededRng(1), cast);
    expect(bag.sort()).toEqual([...cast].sort());
    expect(validateSetup(SCRIPT, count, {
      assignments: bag.map((characterId, index) => ({ seatId: String(index), characterId })),
      bluffs: ['savant', 'artist', 'sage'],
      redHerringSeatId: null,
      drunkShownCharacterId: null,
    })).toEqual([]);
  });
});
