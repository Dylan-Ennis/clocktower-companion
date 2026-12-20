import { describe, it, expect } from 'vitest';
import { scriptsList, charactersForScript, getCharacter } from '@/lib/characters';
import { allModules, buildModuleIndex, moduleFor, moduleOrNull } from './registry';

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
  it('has unique ids for every bundled character', () => {
    const characterCount = scriptsList().flatMap(s => charactersForScript(s.id)).length;
    expect(allModules()).toHaveLength(characterCount);
    expect(new Set(allModules().map((m) => m.id)).size).toBe(characterCount);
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
  it('moduleOrNull finds a module, or says there is none', () => {
    expect(moduleOrNull('imp')?.id).toBe('imp');
    expect(moduleOrNull('nobody')).toBeNull();
  });
  it('every module with resolveAuto declares autoEffect', () => {
    const autos = allModules().filter((m) => m.resolveAuto);
    expect(autos.map((m) => m.id).sort()).toEqual(['butler', 'monk', 'poisoner']);
    for (const m of autos) expect(m.autoEffect, m.id).toBeDefined();
    expect(moduleFor('poisoner').autoEffect).toEqual({ effect: 'poisoned', needsLiveSource: true });
    expect(moduleFor('monk').autoEffect).toEqual({ effect: 'protected', needsLiveSource: false });
    expect(moduleFor('butler').autoEffect).toEqual({ effect: 'master', needsLiveSource: false });
  });
  it('a duplicate id throws', () => {
    expect(() => buildModuleIndex([{ id: 'imp' }, { id: 'imp' }])).toThrow('Duplicate ability module "imp"');
  });
});
