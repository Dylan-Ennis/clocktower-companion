import type { Alignment, Team } from '@/lib/characters';
import type { InfoContext, InfoDraft } from '@/lib/rules/info';
import type { PlayerPrompt } from '@/lib/rules/prompts';

export type EffectKind = 'poisoned' | 'drunk' | 'protected' | 'safe' | 'master' | 'red_herring'
  | 'appears_dead' | 'grandchild' | 'used' | 'exorcised' | 'sober';
export type DeathCause = 'demon_kill' | 'execution' | 'slayer_shot' | 'starpass_self_kill' | 'virgin_trigger' | 'ability' | 'exile' | 'other';

/** Something that changes what a player can be told, or stops their ability: poison, drunkenness, or a Vortox. `by`: the character it comes from, null for the Storyteller's own call. */
export interface Condition { kind: 'poisoned' | 'drunk' | 'false_info'; by: string | null; bySeatId: string | null }

/** The Storyteller's choice for a specific death. Undoing that death also ends the effect. */
export interface DeathChoice {
  deathId: string;
  effect: 'drunk' | 'poisoned';
  targets: string[];
  targetSeatId: string | null;
}

export interface SeatState {
  seatId: string; seatNumber: number;
  characterId: string;            // real character now
  abilityCharacterId?: string;   // works as this character without changing the holder's role
  gainedTonight?: boolean;
  regainedAbility?: boolean;     // a dead player still has their ability
  retainedBy?: string;
  deathChoice?: DeathChoice;
  repeatAbility?: boolean;
  shownCharacterId: string | null; // what the player believes they are (Drunk)
  alignment: Alignment;            // the side they are on now, which an ability can change
  alignmentAtDusk?: Alignment;     // the side they were on when the night began, if it was read (the same otherwise)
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
  /** When a spent ability was used, so a temporary extra use can be counted in its own night and day. */
  usedInPhase?: string;
}
export interface NightState {
  night: number;
  seats: SeatState[];
  effects: ActiveEffect[];           // grows as steps resolve in night order
  /** Seats the Storyteller has cleared of poison tonight, including poison made during a step. */
  poisonClearedSeatIds?: ReadonlySet<string>;
  /** This game and night (game id and phase), to seed a "random" suggestion: add the seat id and pass it to `seededPick`. */
  seed?: string;
  /** What each seat chose last night, for the nights its ability was free to work (the Shabaloth brings someone back from these). */
  lastNight?: { seatId: string; actingAs: string; targetSeatIds: string[] }[];
  /** The real deaths of this night so far, in the order of its steps (whose the Demon's were: the Grandmother). */
  deaths?: PlannedDeath[];
  /** For each revived seat, how many of tonight's deaths preceded its latest revival. */
  deathsBeforeRevival?: ReadonlyMap<string, number>;
  /** The day before this night. */
  today?: DayEvents;
  /**
   * Set while a step is resolved whose player is the first to choose a seat that answers to that
   * (`onTargeted`: the Goon): the seat, and what choosing it did to the chooser, which is already in
   * `effects`. A Demon that picks several was itself until it came to that seat (`beforeTurn`).
   */
  turn?: { seatId: string; effects: ActiveEffect[] };
}
export interface ActionInput {
  seatId: string; actingAs: string;
  repeat?: boolean;
  /** Empty when the player chose nobody. */
  targetSeatIds: string[];
  /** The character the player named, for those who name one (the Gambler, the Courtier). */
  targetCharacterId?: string | null;
}

export interface PlannedDeath {
  seatId: string; cause: DeathCause; sourceCharacterId: string; sourceSeatId: string | null;
  /** Nothing protects from it, and nothing moves it to someone else (the Assassin's kill). */
  unstoppable?: boolean;
}

/**
 * What a seat's ability does about a planned death. 'prevented': it never happens.
 * 'prevented_once': the same, and the ability is then used up (the Fool); asked last, so it is kept
 * when something else saves them. 'appears_dead': they only seem to die. 'redirect_allowed': the
 * Storyteller may choose someone else (the Mayor).
 */
export type DeathAnswer = 'prevented' | 'prevented_once' | 'appears_dead' | 'redirect_allowed';

/** Something the Storyteller may change in a step's suggestion before confirming it. */
export type StepChoice =
  | { kind: 'death_redirect' } | { kind: 'new_demon' } // the kill box only
  | { kind: 'pick_drunk'; seatIds: string[] }   // which one is drunk (the first `drunk` effect on one of these seats)
  | { kind: 'may_revive'; seatIds: string[]; atMost?: number } // who may come back: any of them (at most this many), or nobody
  /** Who dies, or nobody: one of these, with what that death leaves. The suggestion itself kills nobody: the Storyteller picks (the Gossip). */
  | { kind: 'pick_victim'; victims: { death: PlannedDeath; effects: ActiveEffect[] }[] }
  /** Who the good twin is, with what each twin then learns. One has to be picked: the suggestion itself is not a result (the Evil Twin). */
  | { kind: 'pick_twin'; twins: { seatId: string; infoFor: Resolution['infoFor'] }[] };

/** Someone becomes another character, or changes sides. */
export interface RoleChange {
  seatId: string; toCharacterId: string; toAlignment: Alignment;
  /** They stay who they are and only change sides (the Goon). */
  alignmentOnly?: true;
}
/**
 * A step's result as the Storyteller sees and confirms it: what happens to whom. Where each part
 * comes from stays on the server, in the `Resolution`.
 */
export interface StepResult {
  outcome: string;
  deaths: { seatId: string; cause: DeathCause; unstoppable?: boolean }[];
  effects: { seatId: string; effect: EffectKind; endsPhase: string | null }[];
  revivals: string[];
  roleChanges: RoleChange[];
  /** Info this step sends someone else at dawn. */
  infoFor: { seatId: string; draft: InfoDraft }[];
  /** The character whose ability stopped this step's death. */
  blockedBy?: string;
}
export interface Resolution {
  outcome: string;                   // a night_outcome value
  deaths: PlannedDeath[];
  effects: ActiveEffect[];
  /** `sourceCharacterId`: whose ability it was, when not the step's own character's (the Goon's, in the step of whoever chose it). */
  roleChanges: (RoleChange & { sourceCharacterId?: string })[];
  revivals: { seatId: string }[];
  /** How this same step resolves when one of its optional revivals is selected. */
  revivalResults?: Record<string, Resolution>;
  /** What the ST may change before confirming. */
  choices: StepChoice[];
  /** Info this step sends other players at dawn. */
  infoFor: { seatId: string; draft: InfoDraft }[];
  /** Whether the ability worked (false when poisoned or drunk); saved as the action's `ability_worked`. */
  abilityWorked: boolean;
  /** Why the role changes happened: the Demon passing itself on, the Scarlet Woman, or an ability. */
  roleChangeCause: 'starpass' | 'scarlet_woman' | 'ability';
  /** The character whose ability stopped the death (`deathOutcome`), or 'storyteller'; saved as the action's `blocked_by_character_id`. */
  blockedBy?: string;
  /**
   * For the Storyteller to read, never saved: who was to die and lives, and the character whose
   * ability saved them. Null: the killer died, or became drunk or poisoned, before their turn came.
   */
  survivors?: { seatId: string; savedBy: string | null }[];
}

/** The day before this night, for those who learn something about it. */
export interface DayRecord {
  nominatorSeatIds: string[]; yesVoterSeatIds: string[];
  /** Whether every vote counted that day was saved with the voter's name. */
  votesComplete: boolean;
}

/** What a character's `explain` may read. */
export interface Explanation {
  me: SeatState;
  action: ActionInput | null;
  /** The night at this character's turn, and the seats as they were at dusk. */
  state: NightState; atDusk: SeatState[];
  worked: boolean;
  /** A Vortox makes whatever this player learns false. */
  mustLie: boolean;
  /** What affects each player at the end of the night so far. */
  conditions: Record<string, Condition[]>;
  /** Whom this character's own step kills, as suggested or confirmed. */
  kills: string[];
  killedByDemon: boolean;
  day: DayRecord | null;
}

/** What happened during the day before a night. */
export interface DayEvents {
  /** Who died that day, in order; one who only seemed to die counts. A Demon kill marked late belongs to the night before, so it is not here. */
  deaths: { seatId: string; characterId: string; team: Team; cause: DeathCause }[];
  dayAbilities: { seatId: string; characterId: string; targetSeatId: string | null; result: string }[];
}

export interface WakeContext {
  night: number; seat: SeatState; executedToday: boolean; becameDemonTodaySeatId: string | null;
  /** Number of living players at dusk, including Travellers. */
  livingAtDusk?: number;
  today: DayEvents;
  /** Deaths of this night so far, in order. Empty at dusk, when the prompts go out. */
  tonightDeaths: { seatId: string; cause: DeathCause }[];
  /** The effects made before this night that still hold (who the grandchild is). Left out at dusk, when the prompts go out. */
  carried?: ActiveEffect[];
}

/** A choice from an earlier night. */
export interface PastChoice { targetSeatIds: string[]; characterId: string | null; choseNobody: boolean }

/** What a character's phone prompt may depend on, at dusk. */
export interface PromptContext {
  night: number;
  seat: SeatState;
  /**
   * What the seat chose as this character on the very last night. Null when they made no real
   * choice then: nothing to choose, a prompt they never answered, or a night they were exorcised.
   */
  lastNight: PastChoice | null;
  /** The same for the last night they did make a real choice, however long ago (what the Po has earned). */
  lastActed: PastChoice | null;
  /** Their once-per-game ability is spent. */
  used: boolean;
}

export interface InfoHooks {
  /** Given at Start with the role card, like the Demon's own info, not at night (the Lunatic's fake Demon info). */
  atStart?: true;
  /** Given on the first night only: later nights have nothing to suggest, send or show. */
  firstNightOnly?: true;
  /** Give this starting information again when the player returns to life. */
  repeatOnRevival?: true;
  suggest(ctx: InfoContext): InfoDraft | null;
  check(draft: InfoDraft, ctx: InfoContext): { truth: 'true' | 'false' | 'n_a'; involvesRegistration: boolean };
  valid(draft: InfoDraft, ctx: InfoContext): boolean;
  render(draft: InfoDraft, ctx: InfoContext): string;
  /** A word for the Storyteller when no answer can be the truth (default: none). */
  note?(ctx: InfoContext): string | null;
  /**
   * The effects this info brings with it (the Grandmother's grandchild), saved with it. Sending again
   * replaces the earlier unreleased send's effects, and info dropped at dawn takes its effects with it.
   */
  onSent?(draft: InfoDraft, ctx: InfoContext): ActiveEffect[];
}

export interface CharacterModule {
  id: string;
  outsiderShifts?: readonly number[];   // Baron [2]; default [0]
  /** A fixed reduction removes only Outsiders the bag would otherwise contain. */
  capsOutsiderReduction?: true;
  showsAs?: Team;                        // Drunk: 'townsfolk'; Lunatic: 'demon'
  needsRedHerring?: boolean;             // Fortune Teller
  neverWorks?: boolean;                  // Drunk, Lunatic
  /** Drunk all game long, and saved as such (the Drunk). An ability that never works is not drunkenness by itself (the Lunatic). */
  alwaysDrunk?: true;
  /** Acts as the character it shows (`showsAs`), but at its own place in the night (the Lunatic). Without this, at the shown character's (the Drunk). */
  wakesAtOwnOrder?: true;
  /** The real Demon is told who holds this character, with its own Demon info (the Lunatic). */
  toldToDemon?: true;
  registersAs?: { teams: Team[]; alignment?: Alignment }; // Spy, Recluse
  /**
   * The real Demon knows whom this player chooses (the Lunatic): its prompt stays hidden until they
   * have, then says so. A Demon who has not read the choice there as it is in the end learns it at
   * dawn (`untoldChoices`).
   */
  demonWaitsForMe?: true;
  /** The phone's question tonight: `base` (from the character's data) as it is or changed, or null for the decoy. */
  prompt?(base: PlayerPrompt, ctx: PromptContext): PlayerPrompt | null;
  /** When this prompt asks for a character, list only good characters. */
  promptGoodCharacter?: true;
  /** A successful character choice gives the chooser that ability, keeping their own role. */
  borrowsAbility?: true;
  /** The Storyteller may grant the chosen character to the target before later turns. */
  changesCharacter?: true;
  /** Minions killed by this Demon keep their powers. The Storyteller chooses one of these neighbours. */
  retainsKilledMinions?(seats: { seatId: string; characterId: string }[], minionId: string): string[];
  /** At death the Storyteller chooses the player who becomes drunk. */
  drunkOnDeath?: 'drunk';
  /** The Storyteller gives a private reading only after a Demon attack. */
  demonDeathReading?: true;
  /** A night choice the Storyteller needs to see during the following day. */
  dayChoice?: 'curse' | 'claim';
  /** A day without an execution can end the game. */
  needsDailyExecution?: true;
  /** While this player lives and is healthy, whatever a Townsfolk ability tells its player must be false (the Vortox). */
  falsifiesTownsfolk?: true;
  /** Effects tied to current roles and seating, re-evaluated whenever either changes. */
  ongoingEffects?(holder: SeatState, seats: SeatState[]): ActiveEffect[];
  wakes?(ctx: WakeContext): boolean;     // default: has a night order for ctx.night
  resolveAuto?(action: ActionInput, state: NightState): ActiveEffect[]; // Poisoner, Monk, Butler
  /** The effect `resolveAuto` makes, and whether it needs a live source; declared with `resolveAuto`. */
  autoEffect?: { effect: EffectKind; needsLiveSource: boolean };
  /**
   * What this character's other effects need from their source. Never saved with an effect:
   * whoever builds an `ActiveEffect` reads it here (`sourceNeeds`). By the rules an ongoing
   * effect ends when its source dies and pauses while its source is drunk or poisoned, so one
   * normally sets both, `drunk` and `poisoned` included: health.ts follows the chain, and leaves
   * a player drunk by their own doing drunk. What is a mark and not an ability at work (`used`)
   * sets neither. Trouble Brewing's effects keep what they had. One that is `untilNextStep` ends
   * when its source's next step is done: that step makes it again if it goes on (the Pukka's poison).
   */
  effectTraits?: Partial<Record<EffectKind, { needsLiveSource?: boolean; needsHealthySource?: boolean; untilNextStep?: true; permanent?: true }>>;
  /** The suggested result of this character's night step, which the Storyteller confirms. `state` is the night just before it. */
  resolve?(action: ActionInput, state: NightState): Resolution;
  /** What this character's turn does, in plain sentences for the Storyteller. A player is written `{seatId}`; the screen fills in the name. */
  explain?(about: Explanation): string[];
  /** Dawn waits for the Storyteller to confirm this step whenever someone is due to die in it, or is still to be picked. */
  mustConfirm?: true;
  /** The Storyteller pairs this player with one on the other side, who loses the game for their team if executed (the Evil Twin). */
  hasTwin?: true;
  /** Resolve this pick in night order and transfer the Demon's turn immediately on a successful trade. */
  swapsWithDemon?: true;
  /** The sentence someone else reads when this character's step sends them info (default: the plain one for that kind of info). */
  stepInfoText?(draft: InfoDraft, ctx: InfoContext): string;
  /** This character acts because they died (the Moonchild). Everyone else who is dead when their step comes does nothing. */
  actsWhenDead?: true;
  /** The Storyteller records a public statement from this living player by day (the Gossip). */
  dayStatement?: true;
  /** On learning they died, this player chooses a living player (the Moonchild). */
  picksWhenDead?: true;
  /** A timed `used` effect from this character keeps the game going after an execution (the Mastermind). */
  extendsGame?: true;
  /** The Storyteller may have this character die of its own ability at any moment, by day or by night (the Tinker). */
  diesAnytime?: true;
  /**
   * Its step does something whatever the player chooses (the death the Pukka left from last night),
   * so the Storyteller is offered it, with no choice in it, while the player is still choosing.
   */
  actsUnanswered?: true;
  /**
   * What happens when a player chooses this seat with their ability, for the first one tonight in
   * night order (the Goon). `state` is the night just before that step. Null when nothing does. What
   * it does to `actor` holds before their own ability is resolved.
   */
  onTargeted?(holder: SeatState, actor: SeatState, state: NightState): { effects: ActiveEffect[]; roleChanges: RoleChange[] } | null;
  /** Its own ability works even when choosing that seat is what made it drunk (the Assassin kills the Goon). */
  worksDespiteTurn?: true;
  /** 'kill': the Storyteller confirms `resolve` in the kill box (the Imp). Every other `resolve` gets the generic step. */
  stepBox?: 'kill';
  /** Whether an effect this character put on the dying seat stops the death. Asked only while the effect counts. */
  blocksDeath?(effect: ActiveEffect, death: PlannedDeath): boolean; // Monk, Innkeeper
  /** What this seat's own ability does about a death, anyone's. Asked of every seat: check that the holder is alive and healthy. */
  preventsDeath?(death: PlannedDeath, holder: SeatState, state: NightState): DeathAnswer | null; // Soldier, Mayor, Tea Lady
  info?: InfoHooks;
  onDemonDeath?(holder: SeatState, aliveBeforeDeath: number, healthy: boolean, deadDemon: SeatState): { becomesCharacterId: string } | null; // Scarlet Woman
  onNominated?(holder: SeatState, nominator: SeatState, healthy: boolean, nominatedBefore: boolean): { nominatorExecuted: boolean; registrationPossible: boolean } | null; // Virgin
  dayShot?(shooter: SeatState, target: SeatState, healthy: boolean, used: boolean): { hit: boolean; registrationPossible: boolean }; // Slayer
  /** What a confirmed execution sets off. `dies` means a real death. */
  onExecution?(
    executed: SeatState, holder: SeatState, healthy: boolean, dies: boolean, phase: string, seats?: readonly SeatState[],
  ): { stChoice?: 'survives'; effects?: ActiveEffect[]; extraDay?: true } | null;
  loseIfExecuted?: boolean;              // Saint
  finalThreeWin?: boolean;               // Mayor
}
