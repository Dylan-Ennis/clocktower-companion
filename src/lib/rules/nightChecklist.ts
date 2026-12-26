import { characterNightOrder, charactersForScript, getCharacter, getScript, type Character, type SpecialStepKind, type Trigger } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import type { SeatState, WakeContext } from '@/lib/characters/abilities/types';

export interface NightSeat {
  seatId: string;
  /** The seat's current character (after any starpass or Scarlet Woman change). */
  characterId: string;
  drunkShownCharacterId: string | null;
  /** Alive at the start of this night. Build from the dusk snapshot so rows never vanish mid-night. */
  aliveAtDusk: boolean;
  /** Really alive, but dead for everyone at the table since before this night (the Zombuul after its first death). */
  looksDead?: boolean;
  abilityCharacterId?: string;
  gainedTonight?: boolean;
  regainedAbility?: boolean;
  repeatAbility?: boolean;
}

/**
 * What decides which characters wake, besides the seats: the day just over, and this night's deaths
 * so far. Left out, nothing happened.
 */
export type WakeFacts = Pick<WakeContext, 'executedToday' | 'becameDemonTodaySeatId'> & Partial<Pick<WakeContext, 'today' | 'tonightDeaths' | 'carried'>>;

export interface NightContext extends WakeFacts {
  scriptId: string;
  customRoleIds?: readonly string[] | null;
  night: number;
  playerCount: number;
  seats: NightSeat[];
  /** Players who came back in time for their regular place in the night order. */
  revivedBeforeTurn?: ReadonlySet<string>;
  /** Steps the Storyteller has confirmed tonight. They stay on the list even if what woke them is taken back, so they can be too. */
  confirmed?: { seatId: string; actingAs: string }[];
  /** A Snake Charmer trade moves the Demon's turn to the player who made the pick. */
  demonSwaps?: { formerDemon: string; newDemon: string; characterId: string; repeated: boolean }[];
  /** A role or ability acquired after dusk gets a separate turn in the night order. */
  gainedTurns?: GainedTurn[];
}

export interface GainedTurn {
  seatId: string;
  characterId: string;
  actingAs: string;
  source: string;
}

/** A borrowed charm can itself cause a swap. Save that choice in the second-use slot
 * so the subsequent Demon turn still has its own slot. */
export function gainedPromptKind(turn: GainedTurn): 'repeat' | 'after_swap' {
  return moduleFor(turn.actingAs).swapsWithDemon ? 'repeat' : 'after_swap';
}

/** A new ability wakes only if its turn is still ahead, including starting information. */
export function gainedOrder(turn: GainedTurn, night: number, scriptId: string): number | null {
  const acting = getCharacter(turn.actingAs);
  const after = characterNightOrder(getCharacter(turn.source), night, scriptId);
  if (after === null) return null;
  const order = characterNightOrder(acting, night, scriptId);
  if (order !== null) return order > after ? order : null;
  if (acting.actionType === 'info_only' && acting.firstNightOrder !== null) return after + 0.5;
  return null;
}

export type ChecklistStep =
  | { kind: SpecialStepKind }
  | {
      kind: 'character';
      seatId: string;
      characterId: string;
      actingAs: string;
      repeat?: boolean;
      afterSwap?: boolean;
      isDrunk: boolean;
      trigger: Trigger | null;
      hints: string[];
    };

/** Whether this seat's character believes they are another one (the Drunk, the Lunatic). */
const showsAnother = (seat: NightSeat) => moduleFor(seat.characterId).showsAs !== undefined;

/** The character whose ability a seat uses at night (the Drunk uses their shown Townsfolk, the Lunatic their shown Demon). */
export function actingCharacterFor(seat: NightSeat): Character {
  if (seat.abilityCharacterId) return getCharacter(seat.abilityCharacterId);
  if (showsAnother(seat)) {
    if (!seat.drunkShownCharacterId) throw new Error(`${getCharacter(seat.characterId).name} seat ${seat.seatId} needs a shown character`);
    return getCharacter(seat.drunkShownCharacterId);
  }
  return getCharacter(seat.characterId);
}

/**
 * Where a seat that acts as this character stands in the night, or null if nowhere: at that
 * character's place, or at its real character's own (the Lunatic).
 */
export function nightOrderFor(realCharacterId: string, acting: Character, night: number, scriptId?: string): number | null {
  const orderOf = (c: Character) => characterNightOrder(c, night, scriptId);
  return (moduleFor(realCharacterId).wakesAtOwnOrder ? orderOf(getCharacter(realCharacterId)) : null) ?? orderOf(acting);
}

/** The seat as the character modules read it (seat order stands in for the seat number; alignment is the character's own). */
export const asSeat = (seat: NightSeat, index: number): SeatState => ({
  seatId: seat.seatId, seatNumber: index + 1, characterId: seat.characterId, shownCharacterId: seat.drunkShownCharacterId,
  abilityCharacterId: seat.abilityCharacterId, regainedAbility: seat.regainedAbility,
  alignment: getCharacter(seat.characterId).defaultAlignment, aliveAtDusk: seat.aliveAtDusk, alive: seat.aliveAtDusk,
});

/**
 * Whether this character wakes for this seat tonight: it has a night order, and its module's `wakes`
 * (if any) agrees. The checklist and the phone's question both ask here.
 */
export function wakesTonight(c: Character, seat: SeatState, night: number, facts: WakeFacts, duskSeats?: readonly NightSeat[]): boolean {
  if ((night === 1 ? c.firstNightOrder : c.otherNightOrder) === null) return false;
  const { executedToday, becameDemonTodaySeatId, today = { deaths: [], dayAbilities: [] }, tonightDeaths = [], carried } = facts;
  return moduleFor(c.id).wakes?.({
    night, seat, executedToday, becameDemonTodaySeatId, today, tonightDeaths, carried,
    livingAtDusk: duskSeats?.filter(s => s.aliveAtDusk && !s.looksDead).length,
  }) ?? true;
}

/** The ST's checklist for one night, in official night order. */
export function buildNightChecklist(ctx: NightContext): ChecklistStep[] {
  if (!Number.isInteger(ctx.night) || ctx.night < 1) throw new RangeError(`Night numbers start at 1 (got ${ctx.night})`);
  const script = getScript(ctx.scriptId);
  const firstNight = ctx.night === 1;
  const orderOf = (c: Character) => characterNightOrder(c, ctx.night, ctx.scriptId);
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
    isDrunk: showsAnother(seat),
    trigger: acting.trigger,
    // The Drunk's row also reminds the ST that their ability never works.
    hints: showsAnother(seat) ? [...acting.hints, ...getCharacter(seat.characterId).hints] : acting.hints,
  });
  // A character that can make someone the Demon by day (the Scarlet Woman) wakes them that night under its own name.
  const takesOver = firstNight ? [] : charactersForScript(ctx.scriptId, ctx.customRoleIds).filter(c => moduleFor(c.id).onDemonDeath);

  ctx.seats.forEach((seat, index) => {
    if (ctx.demonSwaps?.some(swap => swap.formerDemon === seat.seatId)) return;
    const revived = !!ctx.revivedBeforeTurn?.has(seat.seatId);
    const alive = seat.aliveAtDusk || revived;
    const canAct = alive || seat.regainedAbility === true || !!moduleFor(seat.characterId).actsWhenDead;
    const confirmed = ctx.confirmed?.filter(s => s.seatId === seat.seatId) ?? [];
    if (!canAct && !confirmed.length) return;
    const acting = actingCharacterFor(seat);
    const wakes = (c: Character) => (canAct && wakesTonight(c, { ...asSeat(seat, index), alive }, ctx.night, ctx, ctx.seats))
      || confirmed.some(s => s.actingAs === c.id && orderOf(c) !== null);
    if (seat.seatId === ctx.becameDemonTodaySeatId) {
      for (const c of takesOver) if (c.id !== acting.id && wakes(c)) entries.push({ order: orderOf(c)!, step: characterStep(seat, c) });
    }
    // Told something at Start (the Lunatic): on the first night they have a row even if the Demon they think they are does nothing then.
    const newStartingInfo = (seat.gainedTonight || seat.regainedAbility) && moduleFor(acting.id).info?.firstNightOnly;
    const order = nightOrderFor(seat.characterId, acting, ctx.night, ctx.scriptId)
      ?? (newStartingInfo ? characterNightOrder(acting, 1, ctx.scriptId) : null);
    const toldAtStart = firstNight && !!moduleFor(seat.characterId).info?.atStart;
    const startingInfoAgain = revived && moduleFor(acting.id).info?.repeatOnRevival;
    const replacement = ctx.gainedTurns?.find(t => t.seatId === seat.seatId && t.characterId !== seat.characterId);
    const changedBeforeTurn = replacement && order !== null && order > (orderOf(getCharacter(replacement.source)) ?? Infinity);
    if (order !== null && !changedBeforeTurn && (wakes(acting) || toldAtStart || startingInfoAgain || newStartingInfo)) {
      const step = characterStep(seat, acting);
      entries.push({ order, step });
      const swap = ctx.demonSwaps?.find(s => s.newDemon === seat.seatId);
      if (step.kind === 'character' && seat.repeatAbility && acting.wake === 'dusk' && (!swap || swap.repeated)) {
        entries.push({ order, step: { ...step, repeat: true } });
      }
      if (swap) {
        const demon = getCharacter(swap.characterId);
        const changed = { ...seat, characterId: demon.id };
        const turn = characterStep(changed, demon);
        if (turn.kind === 'character' && wakesTonight(demon, asSeat(changed, index), ctx.night, ctx, ctx.seats)) {
          entries.push({ order: orderOf(demon)!, step: { ...turn, afterSwap: true } });
        }
      }
    }
  });

  for (const turn of ctx.gainedTurns ?? []) {
    const seat = ctx.seats.find(s => s.seatId === turn.seatId);
    const order = gainedOrder(turn, ctx.night, ctx.scriptId);
    if (!seat?.aliveAtDusk || order === null || ctx.demonSwaps?.some(s => s.formerDemon === seat.seatId)) continue;
    const acting = getCharacter(turn.actingAs);
    const step = characterStep({ ...seat, characterId: turn.characterId }, acting);
    if (step.kind === 'character') {
      const extra = gainedPromptKind(turn) === 'repeat' ? { repeat: true } : { afterSwap: true };
      entries.push({ order, step: { ...step, ...extra } });
    }
  }

  // Array.prototype.sort is stable, so equal orders keep seat order.
  return entries.sort((a, b) => a.order - b.order).map(e => e.step);
}
