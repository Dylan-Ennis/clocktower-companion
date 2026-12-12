import { describe, it, expect } from 'vitest';
import { scriptsList, charactersForScript, getCharacter } from '@/lib/characters';
import { allModules, moduleFor } from './registry';

describe('ability registry', () => {
  it('has a matching module for every character in every loaded script', () => {
    for (const s of scriptsList()) {
      for (const c of charactersForScript(s.id)) {
        expect(moduleFor(c.id).id).toBe(c.id);
      }
    }
  });
  it('every module id is a known character', () => {
    for (const m of allModules()) {
      expect(() => getCharacter(m.id)).not.toThrow();
    }
  });
  it('has 22 modules with unique ids', () => {
    expect(new Set(allModules().map((m) => m.id)).size).toBe(22);
  });
  it('carries the plain flags', () => {
    expect(moduleFor('baron').outsiderShifts).toEqual([2]);
    expect(moduleFor('drunk').showsAs).toBe('townsfolk');
    expect(moduleFor('drunk').neverWorks).toBe(true);
    expect(moduleFor('fortuneteller').needsRedHerring).toBe(true);
    expect(moduleFor('spy').registersAs).toEqual({ teams: ['townsfolk', 'outsider'], alignment: 'good' });
    expect(moduleFor('recluse').registersAs).toEqual({ teams: ['minion', 'demon'], alignment: 'evil' });
    expect(moduleFor('saint').loseIfExecuted).toBe(true);
    expect(moduleFor('mayor').finalThreeWin).toBe(true);
  });
  it('throws on an unknown id', () => {
    expect(() => moduleFor('nobody')).toThrow();
  });
});
