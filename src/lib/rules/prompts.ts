import { getCharacter, type ActionType, type Character, type PromptTargets } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import type { PromptContext } from '@/lib/characters/abilities/types';
import { actingCharacterFor, asSeat, wakesTonight, type NightSeat, type WakeFacts } from '@/lib/rules/nightChecklist';

export interface PlayerPrompt {
  /** How many players to choose: exactly this many (0 when only a character is asked for). */
  count: 0 | 1 | 2 | 3;
  /** The player may answer "nobody" instead. */
  optional: boolean;
  /** The player also names a character from the script. */
  chooseCharacter: boolean;
  /** Who may be chosen, going by who the table knew as alive at dusk. */
  targets: PromptTargets;
  /** Seats that can't be chosen, including any the character's ability excludes. */
  notSeatIds: string[];
  title: string;
  header: string | null;
  allowSelf: boolean;
  recordAs: 'night_action' | 'suspicion';
}

/** What every phone without a real night choice shows, so all phones look alike. */
export const DECOY_PROMPT: PlayerPrompt = Object.freeze({
  count: 1,
  optional: false,
  chooseCharacter: false,
  targets: 'any',
  notSeatIds: [],
  title: 'Pick the player you suspect most',
  header: null,
  allowSelf: false,
  recordAs: 'suspicion',
}) as PlayerPrompt;

/** The kinds of choice a phone asks for, and how many players each needs. */
const PLAYERS_ASKED: Partial<Record<ActionType, 0 | 1 | 2>> = {
  choose_character: 0, choose_one_player: 1, choose_player_and_character: 1, choose_two_players: 2,
};

/** Whether this character acts at night by choosing on their phone. */
export function choosesByPrompt(c: Character): boolean {
  return c.wake === 'dusk' && PLAYERS_ASKED[c.actionType] !== undefined;
}

/** The form a character's data asks for. */
function basePrompt(c: Character): PlayerPrompt {
  if (!c.promptTitle) throw new Error(`Character ${c.id} has no prompt title`);
  return {
    count: PLAYERS_ASKED[c.actionType] ?? 1,
    optional: c.promptOptional ?? false,
    chooseCharacter: c.actionType === 'choose_character' || c.actionType === 'choose_player_and_character',
    targets: c.promptTargets ?? 'any',
    notSeatIds: [],
    title: c.promptTitle,
    header: null,
    allowSelf: c.canTargetSelf,
    recordAs: 'night_action',
  };
}

/** What a prompt depends on besides the seat itself. `seats`: everyone at dusk, in seat order. */
export interface PromptHistory extends Pick<PromptContext, 'lastNight' | 'lastActed' | 'used'>, Partial<WakeFacts> {
  seats: NightSeat[];
}

/** Whether a prompt allows this player as a choice, for the seat that is asked. One who looks dead is chosen like the dead. */
export function mayChoose(
  prompt: Pick<PlayerPrompt, 'targets' | 'notSeatIds' | 'allowSelf'>, askedSeatId: string, target: Pick<NightSeat, 'seatId' | 'aliveAtDusk' | 'looksDead'>,
): boolean {
  const alive = target.aliveAtDusk && !target.looksDead;
  return (prompt.targets === 'any' || alive === (prompt.targets === 'alive'))
    && !prompt.notSeatIds.includes(target.seatId)
    && (prompt.allowSelf || target.seatId !== askedSeatId);
}

/** Apply restrictions involving public seat categories to the current list of players. */
export function excludedPromptSeats(
  character: Character, fixed: string[], seats: readonly Pick<NightSeat, 'seatId' | 'characterId'>[],
): string[] {
  if (!character.promptExcludesTravellers) return fixed;
  const travellers = seats.filter(seat => getCharacter(seat.characterId).team === 'traveller').map(seat => seat.seatId);
  return [...new Set([...fixed, ...travellers])];
}

/**
 * The single prompt a seat gets at dusk: its real form, or the decoy. Without a `history` it is
 * the form of a first choice, whoever is at the table.
 */
export function duskPromptFor(seat: NightSeat, night: number, becameDemonTodaySeatId: string | null, history?: PromptHistory): PlayerPrompt {
  if (!Number.isInteger(night) || night < 1) throw new RangeError(`Night numbers start at 1 (got ${night})`);
  if (!seat.aliveAtDusk && !seat.regainedAbility) return DECOY_PROMPT;
  const acting = actingCharacterFor(seat);
  if (acting.promptOnce && history?.used && !seat.regainedAbility && !seat.repeatAbility) return DECOY_PROMPT;
  const at = history?.seats.findIndex(s => s.seatId === seat.seatId) ?? 0;
  const me = asSeat(seat, at);
  if (!choosesByPrompt(acting) || !wakesTonight(acting, me, night, { executedToday: false, ...history, becameDemonTodaySeatId }, history?.seats)) return DECOY_PROMPT;

  const base = basePrompt(acting);
  const ask = moduleFor(acting.id).prompt;
  const prompt = ask ? ask(base, {
    night, seat: me, lastNight: history?.lastNight ?? null, lastActed: history?.lastActed ?? null,
    used: (history?.used ?? false) && !seat.repeatAbility && !seat.regainedAbility,
  }) : base;
  if (!prompt) return DECOY_PROMPT;
  const rules = { ...prompt, notSeatIds: excludedPromptSeats(acting, prompt.notSeatIds, history?.seats ?? []) };
  // Nobody can answer a prompt with too few players to choose from.
  if (history && history.seats.filter(s => mayChoose(rules, seat.seatId, s)).length < rules.count) return DECOY_PROMPT;
  return { ...rules, header: seat.seatId === becameDemonTodaySeatId ? `You are now the ${acting.name}` : null };
}

/** The silent second prompt sent to one player when tonight's events trigger it. */
export function triggeredPromptFor(characterId: string): PlayerPrompt {
  const c = getCharacter(characterId);
  if (c.wake !== 'triggered') throw new Error(`Character ${characterId} is not a triggered character`);
  return basePrompt(c);
}
