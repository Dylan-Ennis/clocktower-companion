import type { Alignment, Team } from '@/lib/characters';
import type { InfoContext, InfoDraft } from '@/lib/rules/info';

export type EffectKind = 'poisoned' | 'drunk' | 'protected' | 'safe' | 'master' | 'red_herring'
  | 'appears_dead' | 'grandchild' | 'used' | 'exorcised';
export type DeathCause = 'demon_kill' | 'execution' | 'slayer_shot' | 'starpass_self_kill' | 'virgin_trigger' | 'ability' | 'other';

export interface SeatState {
  seatId: string; seatNumber: number;
  characterId: string;            // real character now
  shownCharacterId: string | null; // what the player believes they are (Drunk)
  alignment: Alignment;            // the side they are on now, which an ability can change
  aliveAtDusk: boolean;
  alive: boolean;                 // alive at this point of the night (or day)
}
export interface ActiveEffect {
  seatId: string; effect: EffectKind;
  sourceSeatId: string | null; sourceCharacterId: string | null;
  /** The effect ends once its source is dead or no longer this character (the Poisoner's poison). */
  needsLiveSource: boolean;
  /** The effect counts only while its source seat is healthy (the Innkeeper's protection). Default false. */
  needsHealthySource?: boolean;
  /** The last phase the effect is active in; null (the default) leaves it to the rule for its kind (`effectActiveIn`). */
  endsPhase?: string | null;
}
export interface NightState {
  night: number;
  seats: SeatState[];
  effects: ActiveEffect[];           // grows as steps resolve in night order
}
export interface ActionInput { seatId: string; actingAs: string; targetSeatIds: string[] }

export interface PlannedDeath { seatId: string; cause: DeathCause; sourceCharacterId: string; sourceSeatId: string | null }
export interface Resolution {
  outcome: string;                   // a night_outcome value
  deaths: PlannedDeath[];
  effects: ActiveEffect[];
  roleChanges: { seatId: string; toCharacterId: string; toAlignment: Alignment }[];
  revivals: { seatId: string }[];
  /** What the ST may change before confirming. */
  choices: ('death_redirect' | 'new_demon')[];
  /** Whether the ability worked (false when poisoned or drunk); saved as the action's `ability_worked`. */
  abilityWorked: boolean;
  /** Why the role changes happened: the Demon passing itself on, the Scarlet Woman, or an ability. */
  roleChangeCause: 'starpass' | 'scarlet_woman' | 'ability';
}

export interface WakeContext { night: number; seat: SeatState; executedToday: boolean; becameDemonTodaySeatId: string | null }

export interface InfoHooks {
  suggest(ctx: InfoContext): InfoDraft | null;
  check(draft: InfoDraft, ctx: InfoContext): { truth: 'true' | 'false' | 'n_a'; involvesRegistration: boolean };
  valid(draft: InfoDraft, ctx: InfoContext): boolean;
  render(draft: InfoDraft, ctx: InfoContext): string;
  /** A word for the Storyteller when no answer can be the truth (default: none). */
  note?(ctx: InfoContext): string | null;
}

export interface CharacterModule {
  id: string;
  outsiderShifts?: readonly number[];   // Baron [2]; default [0]
  showsAs?: Team;                        // Drunk: 'townsfolk'
  needsRedHerring?: boolean;             // Fortune Teller
  neverWorks?: boolean;                  // Drunk
  registersAs?: { teams: Team[]; alignment?: Alignment }; // Spy, Recluse
  wakes?(ctx: WakeContext): boolean;     // default: has a night order for ctx.night
  resolveAuto?(action: ActionInput, state: NightState): ActiveEffect[]; // Poisoner, Monk, Butler
  /** The effect `resolveAuto` makes, and whether it needs a live source; declared with `resolveAuto`. */
  autoEffect?: { effect: EffectKind; needsLiveSource: boolean };
  /**
   * What this character's other effects need from their source. Never saved with an effect:
   * whoever builds an `ActiveEffect` reads it here (`sourceNeeds`).
   */
  effectTraits?: Partial<Record<EffectKind, { needsLiveSource?: boolean; needsHealthySource?: boolean }>>;
  resolve?(action: ActionInput, state: NightState): Resolution;         // Imp
  preventsDeath?(death: PlannedDeath, holder: SeatState, state: NightState): 'prevented' | 'redirect_allowed' | null; // Soldier, Mayor
  info?: InfoHooks;
  onDemonDeath?(holder: SeatState, aliveBeforeDeath: number, healthy: boolean, deadDemon: SeatState): { becomesCharacterId: string } | null; // Scarlet Woman
  onNominated?(holder: SeatState, nominator: SeatState, healthy: boolean, nominatedBefore: boolean): { nominatorExecuted: boolean; registrationPossible: boolean } | null; // Virgin
  dayShot?(shooter: SeatState, target: SeatState, healthy: boolean, used: boolean): { hit: boolean; registrationPossible: boolean }; // Slayer
  loseIfExecuted?: boolean;              // Saint
  finalThreeWin?: boolean;               // Mayor
}
