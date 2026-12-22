import troubleBrewing from '@/data/characters/trouble-brewing.json';
import badMoonRising from '@/data/characters/bad-moon-rising.json';
import sectsAndViolets from '@/data/characters/sects-and-violets.json';
import type { Character, Edition, ScriptData } from './types';

export type * from './types';

interface ScriptFile {
  script: ScriptData;
  characters: Character[];
}

/** Bundled script files. Later scripts are appended here. */
const files: ScriptFile[] = [troubleBrewing as ScriptFile, badMoonRising as ScriptFile, sectsAndViolets as ScriptFile];

export const TRAVELLER_ID = 'traveller';
const traveller: Character = {
  id: TRAVELLER_ID, name: 'Traveller', team: 'traveller', defaultAlignment: 'good', edition: 'shared',
  firstNightOrder: null, otherNightOrder: null, actionType: 'none', canTargetSelf: false, promptTitle: null,
  wake: 'dusk', trigger: null, abilityText: 'The Storyteller runs this ability.', hints: [],
};

const scripts = new Map<string, ScriptData>();
const characters = new Map<string, Character>([[traveller.id, traveller]]);

/** Adds one file to the lookups, throwing (and adding nothing) if any script or character id is already loaded. */
function addFile(file: ScriptFile): void {
  if (scripts.has(file.script.id)) throw new Error(`Duplicate script id: ${file.script.id}`);
  const seen = new Set<string>();
  for (const c of file.characters) {
    if (characters.has(c.id) || seen.has(c.id)) throw new Error(`Duplicate character id: ${c.id}`);
    seen.add(c.id);
  }
  scripts.set(file.script.id, file.script);
  file.characters.forEach(c => characters.set(c.id, c));
}

files.forEach(addFile);

/** Adds a script file at runtime (tests, later custom scripts). */
export function registerScriptFile(file: ScriptFile): void {
  addFile(file);
}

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

export function regularPlayerCount(seats: readonly { characterId: string }[]): number {
  return seats.filter(seat => getCharacter(seat.characterId).team !== 'traveller').length;
}

export function charactersForScript(scriptId: string): Character[] {
  return getScript(scriptId).characterIds.map(getCharacter);
}

export function scriptsList(): ScriptData[] {
  return [...scripts.values()];
}

/** Ids of scripts a game can be started on; unreleased ones only when allowUnreleased is true. */
export function playableScriptIds(allowUnreleased: boolean): string[] {
  return scriptsList().filter(s => allowUnreleased || s.playable).map(s => s.id);
}

export function editionOf(characterId: string): Edition {
  return getCharacter(characterId).edition;
}
