import { getCharacter, type Character } from '@/lib/characters';
import { actingCharacterFor, type NightSeat } from '@/lib/rules/nightChecklist';

export interface PlayerPrompt {
  count: 1 | 2;
  title: string;
  header: string | null;
  allowSelf: boolean;
  recordAs: 'night_action' | 'suspicion';
}

/** What every phone without a real night choice shows, so all phones look alike. */
export const DECOY_PROMPT: PlayerPrompt = Object.freeze({
  count: 1,
  title: 'Pick the player you suspect most',
  header: null,
  allowSelf: false,
  recordAs: 'suspicion',
}) as PlayerPrompt;

function realPrompt(c: Character, header: string | null = null): PlayerPrompt {
  if (!c.promptTitle) throw new Error(`Character ${c.id} has no prompt title`);
  return {
    count: c.actionType === 'choose_two_players' ? 2 : 1,
    title: c.promptTitle,
    header,
    allowSelf: c.canTargetSelf,
    recordAs: 'night_action',
  };
}

/** The single prompt a seat gets at dusk: its real form, or the decoy. */
export function duskPromptFor(seat: NightSeat, night: number, becameDemonTodaySeatId: string | null): PlayerPrompt {
  if (!Number.isInteger(night) || night < 1) throw new RangeError(`Night numbers start at 1 (got ${night})`);
  if (!seat.aliveAtDusk) return DECOY_PROMPT;
  const acting = actingCharacterFor(seat);
  const actsTonight = (night === 1 ? acting.firstNightOrder : acting.otherNightOrder) !== null;
  const chooses = acting.actionType === 'choose_one_player' || acting.actionType === 'choose_two_players';
  if (acting.wake !== 'dusk' || !chooses || !actsTonight) return DECOY_PROMPT;
  const header = seat.seatId === becameDemonTodaySeatId ? `You are now the ${acting.name}` : null;
  return realPrompt(acting, header);
}

/** The silent second prompt sent to one player when tonight's events trigger it. */
export function triggeredPromptFor(characterId: string): PlayerPrompt {
  const c = getCharacter(characterId);
  if (c.wake !== 'triggered') throw new Error(`Character ${characterId} is not a triggered character`);
  return realPrompt(c);
}
