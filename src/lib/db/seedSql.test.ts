import { readFileSync } from 'node:fs';
import { buildSeedSql } from '@/lib/db/seedSql';
import { getScript, charactersForScript } from '@/lib/characters';

const out = buildSeedSql(getScript('trouble-brewing'), charactersForScript('trouble-brewing'));

describe('buildSeedSql', () => {
  it('inserts the script, 22 characters and 22 links', () => {
    expect(out).toMatch(/insert into scripts/);
    expect((out.match(/^\s*\('[a-z]+', '/gm) ?? []).length).toBe(22);
    expect((out.match(/\('trouble-brewing', '[a-z]+'\)/g) ?? []).length).toBe(22);
  });
  it('escapes single quotes', () => {
    const c = { ...charactersForScript('trouble-brewing')[0], abilityText: "it's" };
    expect(buildSeedSql(getScript('trouble-brewing'), [c])).toContain("it''s");
  });
  it('committed seed migration matches the data file', () => {
    expect(readFileSync('supabase/migrations/20261201000002_seed_trouble_brewing.sql', 'utf8')).toBe(out);
  });
});
