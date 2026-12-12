// Generates a seed migration for one script from the character data.
// Usage: npm run seed:gen -- <scriptId> <outputPath>
// Refuses to overwrite an existing file: old migrations are history.
import { existsSync, writeFileSync } from 'node:fs';
import { buildSeedSql } from '../src/lib/db/seedSql';
import { getScript, charactersForScript } from '../src/lib/characters';

const [scriptId, path] = process.argv.slice(2);
if (!scriptId || !path) {
  console.error('Usage: npm run seed:gen -- <scriptId> <outputPath>');
  process.exit(1);
}
if (existsSync(path)) {
  console.error(`Refusing to overwrite existing file: ${path}`);
  process.exit(1);
}
writeFileSync(path, buildSeedSql(getScript(scriptId), charactersForScript(scriptId)), { flag: 'wx' });
console.log(`wrote ${path}`);
