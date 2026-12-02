import troubleBrewing from '@/data/characters/trouble-brewing.json';
import type { Character, ScriptData } from './types';

export type * from './types';

interface ScriptFile {
  script: ScriptData;
  characters: Character[];
}

const files: ScriptFile[] = [troubleBrewing as ScriptFile];

const scripts = new Map<string, ScriptData>(files.map(f => [f.script.id, f.script]));
const characters = new Map<string, Character>(files.flatMap(f => f.characters).map(c => [c.id, c]));

export function getScript(id: string): ScriptData {
  const script = scripts.get(id);
  if (!script) throw new Error(`Unknown script: ${id}`);
  return script;
}

export function getCharacter(id: string): Character {
  const character = characters.get(id);
  if (!character) throw new Error(`Unknown character: ${id}`);
  return character;
}

export function charactersForScript(scriptId: string): Character[] {
  return getScript(scriptId).characterIds.map(getCharacter);
}
