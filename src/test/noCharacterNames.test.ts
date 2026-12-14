import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { charactersForScript, scriptsList } from '@/lib/characters';

/**
 * The rules and server code must know no character by name: each character's behaviour lives in
 * its own module under src/lib/characters/abilities. This reads every non-test .ts file in
 * src/lib/rules, src/server and the API routes (src/app/api) and fails on any quoted id of a
 * character from a loaded script. UI files (.tsx) are out of scope for release 1.
 */

const ROOTS = ['src/lib/rules', 'src/server', 'src/app/api'];

/** Quoted ids that may stay: the file, a piece of the line that holds the id, and why. */
const ALLOWED: { file: string; line: string; why: string }[] = [
  // An event type name, not a character: stored in events.type and pinned by the golden master (G3).
  { file: 'src/server/day.ts', line: "type: 'virgin'", why: 'event type name' },
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    const skip = !entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts') || entry.name.endsWith('TestKit.ts');
    return skip ? [] : [full];
  });
}

const characterIds = new Set(scriptsList().flatMap(s => charactersForScript(s.id).map(c => c.id)));
const QUOTED = /(['"`])([a-z_]+)\1/g;

describe('no character names outside the modules', () => {
  it('finds the files to check', () => {
    expect(ROOTS.flatMap(root => sourceFiles(path.join(process.cwd(), root))).length).toBeGreaterThan(10);
  });

  it('rules and server files quote no character id', () => {
    const found: string[] = [];
    const used = new Set<(typeof ALLOWED)[number]>();
    const allowed = (file: string, line: string) => {
      const entry = ALLOWED.find(a => a.file === file && line.includes(a.line));
      if (entry) used.add(entry);
      return !!entry;
    };
    for (const file of ROOTS.flatMap(root => sourceFiles(path.join(process.cwd(), root)))) {
      const rel = path.relative(process.cwd(), file).split(path.sep).join('/');
      readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
        for (const [, , id] of line.matchAll(QUOTED)) {
          if (characterIds.has(id) && !allowed(rel, line)) found.push(`${rel}:${i + 1} '${id}'`);
        }
      });
    }
    expect(found).toEqual([]);
    // An entry nothing needs any more should go.
    expect(ALLOWED.filter(a => !used.has(a))).toEqual([]);
  });
});
