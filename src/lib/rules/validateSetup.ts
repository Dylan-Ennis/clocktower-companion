import { charactersForScript, type Character } from '@/lib/characters';
import { distributionFor, MAX_PLAYERS, MIN_PLAYERS, OFFICIAL_MIN_PLAYERS } from '@/lib/rules/setup';

export interface SetupInput {
  assignments: { seatId: string; characterId: string }[];
  drunkShownCharacterId: string | null;
  bluffs: string[];
  redHerringSeatId: string | null;
}

/** Every reason this setup can't be used, as ST-facing sentences. An empty list means it is valid. */
export function validateSetup(scriptId: string, playerCount: number, input: SetupInput): string[] {
  const byId = new Map(charactersForScript(scriptId).map(c => [c.id, c]));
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
    const want = distributionFor(playerCount, { baronInPlay: inPlay('baron') });
    if (count('townsfolk') !== want.townsfolk || count('outsider') !== want.outsider ||
        count('minion') !== want.minion || count('demon') !== want.demon) {
      errors.push(`Expected ${want.townsfolk} Townsfolk, ${want.outsider} Outsiders, ${want.minion} Minions, ${want.demon} Demon`);
    }
  } else if (input.assignments.length === playerCount && playerCount >= MIN_PLAYERS && playerCount < OFFICIAL_MIN_PLAYERS) {
    // 3 or 4 players isn't an official size, so there is no table to hold the Storyteller to.
    // The one thing every game needs is a single Demon.
    if (count('demon') !== 1) errors.push('A game needs exactly 1 Demon');
  }

  if (inPlay('drunk')) {
    const shown = input.drunkShownCharacterId ? byId.get(input.drunkShownCharacterId) : undefined;
    if (!input.drunkShownCharacterId) errors.push('The Drunk needs a shown Townsfolk');
    else if (!shown || shown.team !== 'townsfolk' || inPlay(shown.id)) {
      errors.push('The Drunk must be shown a Townsfolk that is not in play');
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

  const fortuneTellerInPlay = inPlay('fortuneteller') || (inPlay('drunk') && input.drunkShownCharacterId === 'fortuneteller');
  if (fortuneTellerInPlay) {
    if (!input.redHerringSeatId) errors.push('The Fortune Teller needs a red herring');
    else {
      const seat = input.assignments.find(a => a.seatId === input.redHerringSeatId);
      const c = seat && byId.get(seat.characterId);
      if (!c || c.defaultAlignment !== 'good') errors.push('The red herring must be a good player');
    }
  }

  return errors;
}
