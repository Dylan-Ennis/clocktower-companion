/**
 * Day rules: the vote threshold, who is on the block, and pre-fills for the Slayer, the Virgin,
 * the Scarlet Woman and the end of the game. Pure. The Storyteller confirms every result.
 */
import { getCharacter, regularPlayerCount, type Alignment } from '@/lib/characters';
import { takesOverFromDemon } from '@/lib/characters/abilities/deaths';
import { isHealthy } from '@/lib/characters/abilities/health';
import { moduleFor, moduleOrNull } from '@/lib/characters/abilities/registry';
import type { ActiveEffect, SeatState } from '@/lib/characters/abilities/types';

export interface DaySeat {
  seatId: string;
  seatNumber: number;
  /** The real character. */
  characterId: string;
  abilityCharacterId?: string;
  regainedAbility?: boolean;
  alive: boolean;
  /** Poisoned or drunk today (poison lasts from last night through the day). Health is read from `effects`. */
  impaired: boolean;
  /** Every effect that holds today, on any seat: whether one counts can depend on another seat's health. */
  effects: ActiveEffect[];
}

/**
 * Why a game ended. Three are for "only two players left": after the Demon's kill, after an
 * execution (the wrong player voted out with three left), or the plain `final_two` when it
 * happened another way (and for games saved before the other two existed).
 */
export type WinReason = (typeof WIN_REASONS)[number];
export const WIN_REASONS = [
  'demon_executed', 'demon_killed_by_slayer', 'mayor_win',
  'final_two_by_kill', 'final_two_by_execution', 'final_two', 'saint_executed',
  'mastermind_good_executed', 'mastermind_evil_executed', 'mastermind_no_execution',
  'other',
] as const;
export interface WinSuggestion { team: 'good' | 'evil'; reason: WinReason }

const STANDARD_OUTCOMES: readonly WinSuggestion[] = [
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

/** Every way a game can end, as the Storyteller picks it: the winning team with its reason. */
export const OUTCOMES: readonly WinSuggestion[] = [
  ...STANDARD_OUTCOMES,
  { team: 'evil', reason: 'mastermind_good_executed' },
  { team: 'good', reason: 'mastermind_evil_executed' },
  { team: 'good', reason: 'mastermind_no_execution' },
];

export function scriptExtendsGame(characters: readonly { id: string }[]): boolean {
  return characters.some(c => moduleOrNull(c.id)?.extendsGame);
}

export function outcomesForScript(characters: readonly { id: string }[]): readonly WinSuggestion[] {
  return scriptExtendsGame(characters) ? OUTCOMES : STANDARD_OUTCOMES;
}

const team = (s: DaySeat) => getCharacter(s.characterId).team;

/** A day seat as the character modules read it ("alive at dusk" is alive now). */
const asSeat = (s: DaySeat): SeatState => ({
  seatId: s.seatId, seatNumber: s.seatNumber, characterId: s.characterId, shownCharacterId: null,
  abilityCharacterId: s.abilityCharacterId, regainedAbility: s.regainedAbility,
  alignment: getCharacter(s.characterId).defaultAlignment, aliveAtDusk: s.alive, alive: s.alive,
});
/** Not poisoned or drunk today, and not a character whose ability never works (the Drunk). */
const healthy = (s: DaySeat) => isHealthy(s, s.effects);

/** Votes needed to put someone on the block: half the living players, rounded up. */
export function voteThreshold(aliveCount: number): number {
  return Math.ceil(aliveCount / 2);
}

export interface MasterVote { seatId: string; masterSeatId: string }

/** A dead player can spend their ghost vote freely. Only a working ability binds a vote to another player's. */
export function masterVotesFor(seats: DaySeat[]): MasterVote[] {
  return seats.flatMap(s => {
    if ((!s.alive && !s.regainedAbility) || !healthy(s)) return [];
    const master = s.effects.find(e => e.effect === 'master' && e.sourceSeatId === s.seatId);
    return master ? [{ seatId: s.seatId, masterSeatId: master.seatId }] : [];
  });
}

/** The nomination on the block: the highest count that meets its threshold; a tie at the top means nobody. */
export function onTheBlock(noms: { id: string; voteCount: number; threshold: number }[]): string | null {
  const eligible = noms.filter(n => n.voteCount >= n.threshold);
  if (!eligible.length) return null;
  const top = Math.max(...eligible.map(n => n.voteCount));
  const leaders = eligible.filter(n => n.voteCount === top);
  return leaders.length === 1 ? leaders[0].id : null;
}

const hasDayShot = (characterId: string | null) => characterId !== null && !!moduleFor(characterId).dayShot;

/**
 * Who can take a day shot today (the Slayer's): a living player whose real character has one, or
 * who thinks they have one (the Drunk shown as the Slayer), with the shot unused. Null when there
 * is none, so there is nothing to record.
 */
export function slayerShooter(
  seats: { id: string; characterId: string | null; isAlive: boolean; drunkShownCharacterId: string | null }[],
  usedSeatIds: string[],
): string | null {
  const s = seats.find(x => x.isAlive && !usedSeatIds.includes(x.id)
    && (hasDayShot(x.characterId) || hasDayShot(x.drunkShownCharacterId)));
  return s?.id ?? null;
}

/** A public day shot: the shooter's real character decides (the Slayer hits only the Demon, if healthy and unused). */
export function slayerShot(shooter: DaySeat, target: DaySeat, slayerUsed: boolean): { hit: boolean; registrationPossible: boolean } {
  const shot = moduleFor(shooter.abilityCharacterId ?? shooter.characterId)
    .dayShot?.({ ...asSeat(shooter), alive: shooter.alive || shooter.regainedAbility === true }, asSeat(target), healthy(shooter), slayerUsed);
  return { hit: !!shot?.hit, registrationPossible: !!shot?.registrationPossible && healthy(target) };
}

/** A nomination of a character with a nomination ability (the Virgin): whether the nominator is executed. */
export function virginTrigger(virgin: DaySeat, nominator: DaySeat, virginNominatedBefore: boolean): { triggers: boolean; registrationPossible: boolean } {
  const r = moduleFor(virgin.abilityCharacterId ?? virgin.characterId)
    .onNominated?.({ ...asSeat(virgin), alive: virgin.alive || virgin.regainedAbility === true }, asSeat(nominator), healthy(virgin), virginNominatedBefore) ?? null;
  return { triggers: !!r?.nominatorExecuted, registrationPossible: !!r?.registrationPossible && healthy(nominator) };
}

/**
 * Who takes over when the Demon dies by day, and the character they become: the first seat whose
 * ability says so (the Scarlet Woman, alive and healthy with 5 or more alive just before, becomes
 * the Demon that died). Null when nobody does.
 */
export function demonSuccessor(seats: DaySeat[], deadDemonSeatId: string, aliveBeforeDeath: number): { seatId: string; becomesCharacterId: string } | null {
  const demon = seats.find(s => s.seatId === deadDemonSeatId);
  if (!demon) return null;
  const regularAliveBeforeDeath = aliveBeforeDeath - seats.filter(s => s.alive && team(s) === 'traveller').length;
  for (const s of seats) {
    if (s.seatId === deadDemonSeatId) continue;
    const becomesCharacterId = takesOverFromDemon(asSeat(s), asSeat(demon), regularAliveBeforeDeath, healthy(s));
    if (becomesCharacterId) return { seatId: s.seatId, becomesCharacterId };
  }
  return null;
}

/** The seat that takes over from the Demon dying now (the Scarlet Woman's), or null. */
export function scarletWomanTakes(seats: DaySeat[], deadDemonSeatId: string, aliveBeforeDeath: number): string | null {
  return demonSuccessor(seats, deadDemonSeatId, aliveBeforeDeath)?.seatId ?? null;
}

/** Whether the game looks over. Never ends it: the Storyteller confirms. */
export function suggestWin(input: {
  seats: DaySeat[];
  isDay: boolean;
  phase?: string;
  demonDeathCause: string | null;
  /** How the most recent death of all happened (for "only two players left"). */
  lastDeathCause: string | null;
  saintExecutedToday: { impaired: boolean } | null;
  executedToday: boolean;
  /** An active extension, with its last day and the alignment of the player executed on that day. */
  extraDay?: { phase: string; executedAlignment: Alignment | null } | null;
}): { win: WinSuggestion | null; mayorHint: boolean } {
  if (input.extraDay) {
    if (input.phase !== input.extraDay.phase) return { win: null, mayorHint: false };
    const alignment = input.extraDay.executedAlignment;
    if (alignment === 'good') return { win: { team: 'evil', reason: 'mastermind_good_executed' }, mayorHint: false };
    const reason = alignment === 'evil' ? 'mastermind_evil_executed' : 'mastermind_no_execution';
    return { win: { team: 'good', reason }, mayorHint: false };
  }

  const alive = input.seats.filter(s => s.alive);
  const demonAlive = alive.some(s => team(s) === 'demon');
  if (!demonAlive) {
    const reason: WinReason = input.demonDeathCause === 'execution' ? 'demon_executed'
      : input.demonDeathCause === 'slayer_shot' ? 'demon_killed_by_slayer' : 'other';
    return { win: { team: 'good', reason }, mayorHint: false };
  }
  if (input.saintExecutedToday && !input.saintExecutedToday.impaired) {
    return { win: { team: 'evil', reason: 'saint_executed' }, mayorHint: false };
  }
  if (regularPlayerCount(alive) <= 2) {
    const last = input.lastDeathCause;
    const reason: WinReason = last === 'demon_kill' || last === 'starpass_self_kill' ? 'final_two_by_kill'
      : last === 'execution' || last === 'virgin_trigger' ? 'final_two_by_execution' : 'final_two';
    return { win: { team: 'evil', reason }, mayorHint: false };
  }
  const mayor = alive.find(s => moduleFor(s.characterId).finalThreeWin);
  const mayorHint = input.isDay && alive.length === 3 && !input.executedToday && !!mayor && healthy(mayor);
  return { win: null, mayorHint };
}
