import { TRAVELLER_ID } from '@/lib/characters';
import { setRegistrationLookup } from '@/lib/rules/infoHelpers';
import { setDeathHooksLookup } from './deaths';
import { setNeverWorksLookup } from './health';
import type { CharacterModule } from './types';
import { washerwoman } from './tb/washerwoman';
import { librarian } from './tb/librarian';
import { investigator } from './tb/investigator';
import { chef } from './tb/chef';
import { empath } from './tb/empath';
import { fortuneteller } from './tb/fortuneteller';
import { undertaker } from './tb/undertaker';
import { monk } from './tb/monk';
import { ravenkeeper } from './tb/ravenkeeper';
import { virgin } from './tb/virgin';
import { slayer } from './tb/slayer';
import { soldier } from './tb/soldier';
import { mayor } from './tb/mayor';
import { butler } from './tb/butler';
import { drunk } from './tb/drunk';
import { recluse } from './tb/recluse';
import { saint } from './tb/saint';
import { poisoner } from './tb/poisoner';
import { spy } from './tb/spy';
import { scarletwoman } from './tb/scarletwoman';
import { baron } from './tb/baron';
import { imp } from './tb/imp';
import { grandmother } from './bmr/grandmother';
import { sailor } from './bmr/sailor';
import { chambermaid } from './bmr/chambermaid';
import { exorcist } from './bmr/exorcist';
import { innkeeper } from './bmr/innkeeper';
import { gambler } from './bmr/gambler';
import { gossip } from './bmr/gossip';
import { courtier } from './bmr/courtier';
import { professor } from './bmr/professor';
import { minstrel } from './bmr/minstrel';
import { tealady } from './bmr/tealady';
import { pacifist } from './bmr/pacifist';
import { fool } from './bmr/fool';
import { goon } from './bmr/goon';
import { lunatic } from './bmr/lunatic';
import { tinker } from './bmr/tinker';
import { moonchild } from './bmr/moonchild';
import { godfather } from './bmr/godfather';
import { devilsadvocate } from './bmr/devilsadvocate';
import { assassin } from './bmr/assassin';
import { mastermind } from './bmr/mastermind';
import { zombuul } from './bmr/zombuul';
import { pukka } from './bmr/pukka';
import { shabaloth } from './bmr/shabaloth';
import { po } from './bmr/po';
import { sectsAndVioletsModules } from './snv';

const MODULES: CharacterModule[] = [
  { id: TRAVELLER_ID },
  washerwoman,
  librarian,
  investigator,
  chef,
  empath,
  fortuneteller,
  undertaker,
  monk,
  ravenkeeper,
  virgin,
  slayer,
  soldier,
  mayor,
  butler,
  drunk,
  recluse,
  saint,
  poisoner,
  spy,
  scarletwoman,
  baron,
  imp,
  grandmother,
  sailor,
  chambermaid,
  exorcist,
  innkeeper,
  gambler,
  gossip,
  courtier,
  professor,
  minstrel,
  tealady,
  pacifist,
  fool,
  goon,
  lunatic,
  tinker,
  moonchild,
  godfather,
  devilsadvocate,
  assassin,
  mastermind,
  zombuul,
  pukka,
  shabaloth,
  po,
  ...sectsAndVioletsModules,
];

/** Indexes modules by id; two modules with one id is a mistake, not an override. */
export function buildModuleIndex(modules: readonly CharacterModule[]): Map<string, CharacterModule> {
  const index = new Map<string, CharacterModule>();
  for (const m of modules) {
    if (index.has(m.id)) throw new Error(`Duplicate ability module "${m.id}"`);
    index.set(m.id, m);
  }
  return index;
}

const BY_ID = buildModuleIndex(MODULES);

// Injected, not imported: modules may import these helpers, so importing this file there would make a module <-> registry cycle.
setRegistrationLookup((characterId) => BY_ID.get(characterId)?.registersAs);
setNeverWorksLookup((characterId) => {
  const found = BY_ID.get(characterId);
  if (!found) throw new Error(`No ability module for character "${characterId}"`);
  return !!found.neverWorks;
});
setDeathHooksLookup((characterId) => BY_ID.get(characterId));

export function moduleFor(characterId: string): CharacterModule {
  const found = BY_ID.get(characterId);
  if (!found) throw new Error(`No ability module for character "${characterId}"`);
  return found;
}

export function allModules(): CharacterModule[] {
  return [...MODULES];
}

/** The character's module, or null for an id with none (so an odd id never throws). */
export function moduleOrNull(characterId: string): CharacterModule | null {
  return BY_ID.get(characterId) ?? null;
}
