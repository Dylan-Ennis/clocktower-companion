import type { DayView } from '@/server/day';
import type { SetupDraft } from '@/lib/rules/validateSetup';
import type { WinReason, WinSuggestion } from '@/server/endGame';
import type { NightView } from '@/server/nightSt';
import type { RulingsView } from '@/server/storytellerRulings';

export type { DayView, NominationView } from '@/server/day';

export type { EffectKind, StepChoice, StepResult } from '@/lib/characters/abilities/types';
export type { KillOutcome, KillSuggestion, NightRow, NightRowCharacter, NightView, Submission, TriggerState } from '@/server/nightSt';

export interface StSeat {
  id: string;
  playerId: string;
  seatNumber: number;
  displayName: string;
  travellerRole?: string;
  released: boolean;
  currentCharacterId: string | null;
  drunkShownCharacterId: string | null;
  alignment: 'good' | 'evil' | null;
  /** Really alive. `looksDead`: but dead for everyone else at the table, with tonight's deaths in it. */
  isAlive: boolean;
  looksDead: boolean;
  ghostVoteUsed: boolean;
  revealedRole: boolean;
  /** This seat's (latest) death, if it happened in the current phase and the Storyteller can still undo it. */
  undoableDeathId: string | null;
  /** Their own ability can kill them at any moment (the Tinker): the Storyteller has a button for it. */
  diesAnytime: boolean;
}

export interface StCharacter {
  id: string;
  name: string;
  team: 'townsfolk' | 'outsider' | 'minion' | 'demon' | 'traveller';
  defaultAlignment: 'good' | 'evil';
  abilityText: string;
}

export interface StView {
  game: {
    id: string; roomCode: string; status: string; playerCount: number; currentPhase: string | null; isPractice: boolean; scriptId: string; channelKey: string;
    /** The day timer's end (by day only), and the server's clock to count down against. */
    timer: { endsAt: string } | null; now: string;
    playMode: 'in_person' | 'online';
    travellerCount?: number;
  };
  seats: StSeat[];
  departedTravellers?: { id: string; displayName: string }[];
  night: NightView | null;
  day: DayView | null;
  end: { suggestion: WinSuggestion | null; mayorHint: boolean; result: { team: 'good' | 'evil'; reason: WinReason; notes: string | null } | null };
  setup: { bluffs: (string | null)[]; redHerringSeatId: string | null; drunkShownCharacterId: string | null; baronInPlay: boolean } | null;
  setupDraft?: SetupDraft;
  characters: StCharacter[];
  storytellerRulings?: RulingsView;
}
