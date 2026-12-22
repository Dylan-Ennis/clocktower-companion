export type Team = 'townsfolk' | 'outsider' | 'minion' | 'demon' | 'traveller';
export type Edition = 'tb' | 'bmr' | 'snv' | 'shared';
export type Alignment = 'good' | 'evil';
export type ActionType =
  | 'choose_one_player'
  | 'choose_two_players'
  | 'choose_character'
  | 'choose_player_and_character'
  | 'info_only'
  | 'on_death'
  | 'see_grimoire'
  | 'receive_only'
  | 'day_ability'
  | 'none';
export type Wake = 'dusk' | 'triggered';
export type PromptTargets = 'any' | 'alive' | 'dead';
export type Trigger = 'died_tonight';
export type SpecialStepKind = 'dusk' | 'minion_info' | 'demon_info' | 'dawn';

export interface Character {
  id: string;
  name: string;
  team: Team;
  defaultAlignment: Alignment;
  edition: Edition;
  firstNightOrder: number | null;
  otherNightOrder: number | null;
  actionType: ActionType;
  canTargetSelf: boolean;
  promptTitle: string | null;
  wake: Wake;
  trigger: Trigger | null;
  /** Short summary in our own words (not official card text). */
  abilityText: string;
  /** Storyteller hints shown on the night checklist. */
  hints: string[];
  /** Which players the phone offers as targets. JSON only, not stored in the database. Default 'any'. */
  promptTargets?: PromptTargets;
  /** True when the player may submit "nobody" (once-per-game abilities, the Po). JSON only. Default false. */
  promptOptional?: boolean;
  /** A submitted choice spends this prompt until the seat gains the role again. Passing leaves it available. */
  promptOnce?: true;
  /** Public Traveller seats cannot be chosen on this prompt. */
  promptExcludesTravellers?: true;
}

export interface SpecialStep {
  kind: SpecialStepKind;
  order: number;
  minPlayers: number | null;
}

export interface ScriptData {
  id: string;
  name: string;
  isOfficial: boolean;
  /** Release state of the app, not part of the script itself: false hides it until released. */
  playable: boolean;
  /** Allows the Storyteller to record rulings and send private instructions during a game. */
  storytellerRulings?: true;
  characterIds: string[];
  firstNight: SpecialStep[];
  otherNights: SpecialStep[];
}
