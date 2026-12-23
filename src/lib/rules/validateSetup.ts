import { charactersForScript, type Character, type Team } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { canBeShown, distributionFor, MAX_PLAYERS, MIN_PLAYERS, OFFICIAL_MIN_PLAYERS, outsiderShiftsFor, shownTeamOf } from '@/lib/rules/setup';

export interface SetupInput {
  assignments: { seatId: string; characterId: string }[];
  drunkShownCharacterId: string | null;
  lunaticShownCharacterId?: string | null;
  bluffs: string[];
  redHerringSeatId: string | null;
}

/** Character choices in seat-number order. An empty string leaves the seat unassigned. */
export interface SetupDraft {
  scriptId: string;
  characterIds: string[];
  drunkShownCharacterId: string | null;
  lunaticShownCharacterId?: string | null;
  bluffs: string[];
  redHerringSeatNumber: number | null;
}

const TEAM_WORD: Record<Team, string> = { townsfolk: 'Townsfolk', outsider: 'Outsider', minion: 'Minion', demon: 'Demon', traveller: 'Traveller' };

/** The character a player believes they are when theirs shows as another, else null. */
type ShownChoices = Pick<SetupInput, 'drunkShownCharacterId' | 'lunaticShownCharacterId'>;

export function shownCharacterOf(characterId: string, input: ShownChoices): string | null {
  const team = shownTeamOf(characterId);
  // Earlier setups use the same field for either role, because they could never be in play together.
  if (team === 'demon' && input.lunaticShownCharacterId !== undefined) return input.lunaticShownCharacterId;
  return team ? input.drunkShownCharacterId : null;
}

/**
 * Whether a character in this setup needs a red herring (the Fortune Teller), counting the character a
 * Drunk is shown. Every assigned id must be a known character.
 */
export function needsRedHerring(input: Pick<SetupInput, 'assignments'> & ShownChoices): boolean {
  return input.assignments.some(a => {
    const shown = shownCharacterOf(a.characterId, input);
    return shown ? !!moduleFor(shown).needsRedHerring : !!moduleFor(a.characterId).needsRedHerring;
  });
}

/** Every reason this setup can't be used, as ST-facing sentences. An empty list means it is valid. */
export function validateSetup(scriptId: string, playerCount: number, input: SetupInput, customRoleIds?: readonly string[] | null): string[] {
  const byId = new Map(charactersForScript(scriptId, customRoleIds).map(c => [c.id, c]));
  const errors: string[] = [];

  const seatIds = input.assignments.map(a => a.seatId);
  if (input.assignments.length !== playerCount || new Set(seatIds).size !== seatIds.length) {
    errors.push('Every seat needs exactly one character');
  }

  const assigned: Character[] = [];
  for (const a of input.assignments) {
    const c = byId.get(a.characterId);
    if (!c) errors.push(`Unknown character: ${a.characterId}`);
    else assigned.push(c);
  }

  const seen = new Set<string>();
  for (const c of assigned) {
    if (seen.has(c.id)) errors.push(`${c.name} is assigned twice`);
    seen.add(c.id);
  }
  const inPlay = (id: string) => seen.has(id);

  const count = (team: string) => assigned.filter(c => c.team === team).length;
  if (input.assignments.length === playerCount && playerCount >= OFFICIAL_MIN_PLAYERS && playerCount <= MAX_PLAYERS) {
    const wants = outsiderShiftsFor(assigned.map(c => c.id), playerCount)
      .map(outsiderShift => distributionFor(playerCount, { outsiderShift }));
    const matches = (want: (typeof wants)[number]) => count('townsfolk') === want.townsfolk && count('outsider') === want.outsider &&
        count('minion') === want.minion && count('demon') === want.demon;
    if (!wants.some(matches)) {
      const options = wants.map(want => `${want.townsfolk} Townsfolk, ${want.outsider} Outsiders, ${want.minion} Minions, ${want.demon} Demon`);
      errors.push(options.length ? `Expected ${options.join(' or ')}` : 'The assigned characters cannot make a legal Outsider count for this game');
    }
  } else if (input.assignments.length === playerCount && playerCount >= MIN_PLAYERS && playerCount < OFFICIAL_MIN_PLAYERS) {
    // 3 or 4 players isn't an official size, so there is no table to hold the Storyteller to.
    // The one thing every game needs is a single Demon.
    if (count('demon') !== 1) errors.push('A game needs exactly 1 Demon');
  }

  for (const c of assigned) {
    const showsAs = shownTeamOf(c.id);
    if (!showsAs) continue;
    const shownId = shownCharacterOf(c.id, input);
    const shown = shownId ? byId.get(shownId) : undefined;
    if (!shownId) errors.push(`The ${c.name} needs a shown ${TEAM_WORD[showsAs]}`);
    else if (!shown || !canBeShown(showsAs, shown, seen)) {
      const word = TEAM_WORD[showsAs];
      const where = showsAs === 'demon' ? 'on this script' : 'that is not in play';
      errors.push(`The ${c.name} must be shown ${/^[AEIOU]/.test(word) ? 'an' : 'a'} ${word} ${where}`);
    }
  }

  const bluffs = input.bluffs.filter(Boolean);
  if (playerCount >= 7 && (bluffs.length !== 3 || new Set(bluffs).size !== 3)) {
    errors.push('Pick 3 different Demon bluffs');
  } else if (playerCount < 7 && (bluffs.length > 3 || new Set(bluffs).size !== bluffs.length)) {
    errors.push('Demon bluffs must be different, at most 3');
  }
  if (bluffs.some(id => { const c = byId.get(id); return !c || c.defaultAlignment !== 'good' || inPlay(id); })) {
    errors.push('Demon bluffs must be good characters not in play');
  }

  // The character that needs one: real, or the one a Drunk is shown (only once that is a known character).
  const herringFor = assigned.map(c => {
    const shownId = shownCharacterOf(c.id, input);
    return shownId ? byId.get(shownId) : c;
  }).find(c => c && moduleFor(c.id).needsRedHerring);
  if (herringFor) {
    if (!input.redHerringSeatId) errors.push(`The ${herringFor.name} needs a red herring`);
    else {
      const seat = input.assignments.find(a => a.seatId === input.redHerringSeatId);
      const c = seat && byId.get(seat.characterId);
      if (!c || c.defaultAlignment !== 'good') errors.push('The red herring must be a good player');
    }
  }

  return errors;
}
