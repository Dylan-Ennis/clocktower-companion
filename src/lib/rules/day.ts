/**
 * Day rules: the vote threshold, who is on the block, and pre-fills for the Slayer, the Virgin,
 * the Scarlet Woman and the end of the game. Pure. The Storyteller confirms every result.
 */
import { getCharacter } from '@/lib/characters';

export interface DaySeat {
  seatId: string;
  seatNumber: number;
  /** The real character. */
  characterId: string;
  alive: boolean;
  /** Poisoned today (poison lasts from last night through the day). */
  poisoned: boolean;
}

/**
 * Why a game ended. Three are for "only two players left": after the Demon's kill, after an
 * execution (the wrong player voted out with three left), or the plain `final_two` when it
 * happened another way (and for games saved before the other two existed).
 */
export type WinReason =
  | 'demon_executed' | 'demon_killed_by_slayer' | 'mayor_win'
  | 'final_two_by_kill' | 'final_two_by_execution' | 'final_two' | 'saint_executed'
  | 'other';
export const WIN_REASONS: readonly WinReason[] = [
  'demon_executed', 'demon_killed_by_slayer', 'mayor_win',
  'final_two_by_kill', 'final_two_by_execution', 'final_two', 'saint_executed',
  'other',
];
/** Every way a game can end, as the Storyteller picks it: the winning team with its reason. */
export const OUTCOMES: readonly { team: 'good' | 'evil'; reason: WinReason }[] = [
  { team: 'good', reason: 'demon_executed' },
  { team: 'good', reason: 'demon_killed_by_slayer' },
  { team: 'good', reason: 'mayor_win' },
  { team: 'good', reason: 'other' },
  { team: 'evil', reason: 'final_two_by_kill' },
  { team: 'evil', reason: 'final_two_by_execution' },
  { team: 'evil', reason: 'final_two' },
  { team: 'evil', reason: 'saint_executed' },
  { team: 'evil', reason: 'other' },
];
export interface WinSuggestion { team: 'good' | 'evil'; reason: WinReason }

const team = (s: DaySeat) => getCharacter(s.characterId).team;
/** Not poisoned and not the Drunk. */
const healthy = (s: DaySeat) => !s.poisoned && s.characterId !== 'drunk';

/** Votes needed to put someone on the block: half the living players, rounded up. */
export function voteThreshold(aliveCount: number): number {
  return Math.ceil(aliveCount / 2);
}

/** The nomination on the block: the highest count that meets its threshold; a tie at the top means nobody. */
export function onTheBlock(noms: { id: string; voteCount: number; threshold: number }[]): string | null {
  const eligible = noms.filter(n => n.voteCount >= n.threshold);
  if (!eligible.length) return null;
  const top = Math.max(...eligible.map(n => n.voteCount));
  const leaders = eligible.filter(n => n.voteCount === top);
  return leaders.length === 1 ? leaders[0].id : null;
}

/**
 * Who can take the Slayer shot today: the living Slayer (or the Drunk who thinks they're the
 * Slayer) whose shot is unused. Null when there is none, so there is nothing to record.
 */
export function slayerShooter(
  seats: { id: string; characterId: string | null; isAlive: boolean; drunkShownCharacterId: string | null }[],
  usedSeatIds: string[],
): string | null {
  const s = seats.find(x => x.isAlive && !usedSeatIds.includes(x.id)
    && (x.characterId === 'slayer' || (x.characterId === 'drunk' && x.drunkShownCharacterId === 'slayer')));
  return s?.id ?? null;
}

/** A public Slayer shot: only a healthy, unused, real Slayer hits, and only the Demon. */
export function slayerShot(shooter: DaySeat, target: DaySeat, slayerUsed: boolean): { hit: boolean; registrationPossible: boolean } {
  const works = shooter.characterId === 'slayer' && healthy(shooter) && !slayerUsed;
  return {
    hit: works && team(target) === 'demon',
    registrationPossible: works && target.characterId === 'recluse',
  };
}

/** The Virgin's first nomination: a Townsfolk nominator is executed, if the Virgin is healthy. */
export function virginTrigger(virgin: DaySeat, nominator: DaySeat, virginNominatedBefore: boolean): { triggers: boolean; registrationPossible: boolean } {
  const works = virgin.characterId === 'virgin' && healthy(virgin) && !virginNominatedBefore;
  return {
    triggers: works && team(nominator) === 'townsfolk',
    registrationPossible: works && nominator.characterId === 'spy',
  };
}

/** The Scarlet Woman becomes the Imp if the Demon dies with 5 or more alive just before, and she is alive and healthy. */
export function scarletWomanTakes(seats: DaySeat[], deadDemonSeatId: string, aliveBeforeDeath: number): string | null {
  if (aliveBeforeDeath < 5) return null;
  const sw = seats.find(s => s.characterId === 'scarletwoman' && s.seatId !== deadDemonSeatId);
  return sw && sw.alive && healthy(sw) ? sw.seatId : null;
}

/** Whether the game looks over. Never ends it: the Storyteller confirms. */
export function suggestWin(input: {
  seats: DaySeat[];
  isDay: boolean;
  demonDeathCause: string | null;
  /** How the most recent death of all happened (for "only two players left"). */
  lastDeathCause: string | null;
  saintExecutedToday: { poisoned: boolean } | null;
  executedToday: boolean;
}): { win: WinSuggestion | null; mayorHint: boolean } {
  const alive = input.seats.filter(s => s.alive);
  const demonAlive = alive.some(s => team(s) === 'demon');
  if (!demonAlive) {
    const reason: WinReason = input.demonDeathCause === 'execution' ? 'demon_executed'
      : input.demonDeathCause === 'slayer_shot' ? 'demon_killed_by_slayer' : 'other';
    return { win: { team: 'good', reason }, mayorHint: false };
  }
  if (input.saintExecutedToday && !input.saintExecutedToday.poisoned) {
    return { win: { team: 'evil', reason: 'saint_executed' }, mayorHint: false };
  }
  if (alive.length <= 2) {
    const last = input.lastDeathCause;
    const reason: WinReason = last === 'demon_kill' || last === 'starpass_self_kill' ? 'final_two_by_kill'
      : last === 'execution' || last === 'virgin_trigger' ? 'final_two_by_execution' : 'final_two';
    return { win: { team: 'evil', reason }, mayorHint: false };
  }
  const mayor = alive.find(s => s.characterId === 'mayor');
  const mayorHint = input.isDay && alive.length === 3 && !input.executedToday && !!mayor && healthy(mayor);
  return { win: null, mayorHint };
}
