import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { charactersForScript, scriptsList } from '@/lib/characters';

/**
 * Character behavior lives in the modules under src/lib/characters/abilities. The rules,
 * server and app use those capabilities and the script's data for character names.
 */
const ROOTS = ['src/lib/rules', 'src/server', 'src/app'];

// This event type is stored in events.type and pinned by the golden master (G3).
const LEGACY_EVENT = { file: 'src/server/day.ts', property: "type: 'virgin'" };

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    const skip = !/\.[jt]sx?$/.test(entry.name) || /\.(test|spec)\.[jt]sx?$/.test(entry.name)
      || entry.name.endsWith('TestKit.ts');
    return skip ? [] : [full];
  });
}

const characters = scriptsList().flatMap(s => charactersForScript(s.id));
const characterIds = new Set(characters.map(c => c.id));
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Keep the source spelling of an apostrophe so diagnostics retain the original text and line.
const apostrophe = "(?:['’]|&(?:apos|rsquo|#0*(?:39|8217)|#[xX]0*(?:27|2019));)";
const names = characters.map(c => c.name.split(/['’]/).map(escapeRegex).join(apostrophe));
const characterNames = new RegExp(`\\b(?:${names.join('|')})\\b`, 'g');
const pathLiteral = /^(?:\.{0,2}\/|https?:\/\/)\S*$/;
const copyAttributes = new Set(['alt', 'aria-description', 'aria-label', 'aria-valuetext', 'children', 'label', 'placeholder', 'title']);

function isJsxCopy(node: ts.Node): boolean {
  if (ts.isJsxText(node)) return true;
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isJsxAttribute(parent)) return copyAttributes.has(parent.name.getText());
    if (ts.isJsxExpression(parent) && !ts.isJsxAttribute(parent.parent)) return true;
  }
  return false;
}

function characterLiterals(file: string, text: string) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const hits: { line: number; value: string; legacyEvent: boolean }[] = [];
  const record = (pos: number, value: string, legacyEvent = false) => {
    hits.push({ line: source.getLineAndCharacterOfPosition(pos).line + 1, value, legacyEvent });
  };
  function visit(node: ts.Node) {
    if (ts.isStringLiteralLike(node) && characterIds.has(node.text)) {
      const parent = node.parent;
      const legacyEvent = file === LEGACY_EVENT.file && ts.isPropertyAssignment(parent)
        && parent.initializer === node && parent.getText(source) === LEGACY_EVENT.property;
      // The step result's `effect` field uses the stored EffectKind value for drunkenness.
      const stepEffect = file === 'src/app/st/[gameId]/StepBox.tsx' && node.text === 'drunk'
        && ts.isBinaryExpression(parent) && parent.right === node
        && parent.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
        && ts.isPropertyAccessExpression(parent.left) && parent.left.name.text === 'effect';
      if (!stepEffect) record(node.getStart(source), node.text, legacyEvent);
    }
    if (file.startsWith('src/app/')
        && (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node))
        && (!pathLiteral.test(node.text) || isJsxCopy(node))) {
      const start = ts.isJsxText(node) ? node.getFullStart() : node.getStart(source) + 1;
      for (const match of node.text.matchAll(characterNames)) {
        record(start + match.index, match[0]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return hits;
}

describe('no character names outside the modules', () => {
  it('finds the files to check', () => {
    expect(ROOTS.flatMap(root => sourceFiles(path.join(process.cwd(), root))).length).toBeGreaterThan(10);
  });

  it('flags a quoted character id', () => {
    expect(characterLiterals('src/app/fixture.ts', "const choice = 'poisoner';"))
      .toEqual([{ line: 1, value: 'poisoner', legacyEvent: false }]);
  });

  it('flags JSX copy and accessible labels that use character names', () => {
    const fixture = '<button aria-label="Wake the Ravenkeeper">Wake the Ravenkeeper</button>';
    expect(characterLiterals('src/app/fixture.tsx', fixture)).toEqual([
      { line: 1, value: 'Ravenkeeper', legacyEvent: false },
      { line: 1, value: 'Ravenkeeper', legacyEvent: false },
    ]);
  });

  it.each(['&apos;', '&#39;', '&#x27;', '’', '&rsquo;'])('flags an apostrophe written as %s in JSX copy and labels', apostrophe => {
    const name = `Devil${apostrophe}s Advocate`;
    const fixture = `<button aria-label="${name}">\n  ${name}\n</button>`;
    expect(characterLiterals('src/app/fixture.tsx', fixture)).toEqual([
      { line: 1, value: name, legacyEvent: false },
      { line: 2, value: name, legacyEvent: false },
    ]);
  });

  it.each([
    '<button aria-label="/Spy">/Spy</button>',
    "<button aria-label={`/Spy${suffix}`}>{'/Spy'}</button>",
  ])('flags path-shaped JSX copy and labels in %s', fixture => {
    expect(characterLiterals('src/app/fixture.tsx', fixture)).toEqual([
      { line: 1, value: 'Spy', legacyEvent: false },
      { line: 1, value: 'Spy', legacyEvent: false },
    ]);
  });

  it('ignores comments and names inside endpoint paths', () => {
    expect(characterLiterals('src/app/fixture.ts', "// The 'poisoner'\npost('/st/Poisoner');")).toEqual([]);
    expect(characterLiterals('src/app/fixture.tsx', '<a href="/st/Poisoner">Open</a>')).toEqual([]);
  });

  it('allows the StepBox effect comparison while still flagging a character id', () => {
    const fixture = "e.effect === 'drunk';\nrow.characterId === 'drunk';";
    expect(characterLiterals('src/app/st/[gameId]/StepBox.tsx', fixture))
      .toEqual([{ line: 2, value: 'drunk', legacyEvent: false }]);
  });

  it('rules, server and app quote no character ids, and app copy uses no literal character names', () => {
    const hits = ROOTS.flatMap(root => sourceFiles(path.join(process.cwd(), root))).flatMap(file => {
      const rel = path.relative(process.cwd(), file).split(path.sep).join('/');
      return characterLiterals(rel, readFileSync(file, 'utf8')).map(hit => ({ ...hit, file: rel }));
    });
    expect(hits.filter(hit => !hit.legacyEvent).map(hit => `${hit.file}:${hit.line} '${hit.value}'`)).toEqual([]);
    expect(hits.filter(hit => hit.legacyEvent)).toHaveLength(1);
  });
});
