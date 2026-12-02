import { getCharacter, getScript, type Character, type SpecialStepKind, type Trigger } from '@/lib/characters';

export interface NightSeat {
  seatId: string;
  /** The seat's current character (after any starpass or Scarlet Woman change). */
  characterId: string;
  drunkShownCharacterId: string | null;
  /** Alive at the start of this night. Build from the dusk snapshot so rows never vanish mid-night. */
  aliveAtDusk: boolean;
}

export interface NightContext {
  scriptId: string;
  night: number;
  playerCount: number;
  seats: NightSeat[];
  executedToday: boolean;
  becameDemonTodaySeatId: string | null;
}

export type ChecklistStep =
  | { kind: SpecialStepKind }
  | {
      kind: 'character';
      seatId: string;
      characterId: string;
      actingAs: string;
      isDrunk: boolean;
      trigger: Trigger | null;
      hints: string[];
    };

/** The character whose ability a seat uses at night (the Drunk uses their shown Townsfolk). */
export function actingCharacterFor(seat: NightSeat): Character {
  if (seat.characterId === 'drunk') {
    if (!seat.drunkShownCharacterId) throw new Error(`Drunk seat ${seat.seatId} needs a shown character`);
    return getCharacter(seat.drunkShownCharacterId);
  }
  return getCharacter(seat.characterId);
}

/** The ST's checklist for one night, in official night order. */
export function buildNightChecklist(ctx: NightContext): ChecklistStep[] {
  if (!Number.isInteger(ctx.night) || ctx.night < 1) throw new RangeError(`Night numbers start at 1 (got ${ctx.night})`);
  const script = getScript(ctx.scriptId);
  const firstNight = ctx.night === 1;
  const orderOf = (c: Character) => (firstNight ? c.firstNightOrder : c.otherNightOrder);
  const entries: { order: number; step: ChecklistStep }[] = [];

  for (const special of firstNight ? script.firstNight : script.otherNights) {
    if (special.minPlayers === null || ctx.playerCount >= special.minPlayers) {
      entries.push({ order: special.order, step: { kind: special.kind } });
    }
  }

  const characterStep = (seat: NightSeat, acting: Character): ChecklistStep => ({
    kind: 'character',
    seatId: seat.seatId,
    characterId: seat.characterId,
    actingAs: acting.id,
    isDrunk: seat.characterId === 'drunk',
    trigger: acting.trigger,
    // The Drunk's row also reminds the ST that their ability never works.
    hints: seat.characterId === 'drunk' ? [...acting.hints, ...getCharacter('drunk').hints] : acting.hints,
  });

  for (const seat of ctx.seats) {
    if (!seat.aliveAtDusk) continue;
    const acting = actingCharacterFor(seat);

    if (!firstNight && seat.seatId === ctx.becameDemonTodaySeatId) {
      const scarletWoman = getCharacter('scarletwoman');
      entries.push({ order: scarletWoman.otherNightOrder!, step: characterStep(seat, scarletWoman) });
    }

    const order = orderOf(acting);
    if (order === null) continue;
    // The Scarlet Woman only wakes on the night she became the Demon (handled above).
    if (acting.id === 'scarletwoman') continue;
    if (acting.id === 'undertaker' && !ctx.executedToday) continue;
    entries.push({ order, step: characterStep(seat, acting) });
  }

  // Array.prototype.sort is stable, so equal orders keep seat order.
  return entries.sort((a, b) => a.order - b.order).map(e => e.step);
}
