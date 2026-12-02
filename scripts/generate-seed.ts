// Regenerates the seed migration from the character data. Run: npm run seed:gen
import { writeFileSync } from 'node:fs';
import { buildSeedSql } from '../src/lib/db/seedSql';
import { getScript, charactersForScript } from '../src/lib/characters';

const path = 'supabase/migrations/20261201000002_seed_trouble_brewing.sql';
writeFileSync(path, buildSeedSql(getScript('trouble-brewing'), charactersForScript('trouble-brewing')));
console.log(`wrote ${path}`);
