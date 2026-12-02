# Plan 5: The day — nominations, votes, executions, Slayer and Virgin, deaths, and the end of the game

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** During the day, the ST logs what happens at the table in a few taps:
- nominations;
- the vote count, or each vote at the "full" logging level;
- who is on the block, and the execution;
- Slayer shots and Virgin triggers;
- any other death.

The app works out the vote threshold and who is on the block. It pre-fills each Slayer shot, Virgin trigger and Scarlet Woman takeover, and suggests when the game is over and who won. The ST confirms the end, and every phone then shows the result. Dead players' phones show that they're dead and whether their ghost vote is used.

**Architecture:**
- **Pure day rules** in `src/lib/rules/day.ts`: threshold, block, Slayer, Virgin, Scarlet Woman, win suggestion.
- **Server services**:
  - `src/server/day.ts`: nominations, votes, executions, abilities, deaths, ghost votes, logging level;
  - `src/server/endGame.ts`: win suggestion, ending the game.
  - They use the same pattern as Plans 2–4: lock the game row, one transaction, an event in the same transaction, and rings returned for the route to send after the commit.
- **Screens**: the ST page gets a Day panel and an End game panel; phones get a dead/ghost-vote line and a "game over" screen.

**Tech Stack:** unchanged.

**Spec:** [design](../specs/2026-12-01-clocktower-companion-design.md) §5 (win checks the ST confirms), §8, §9, §10 (logging level), §11; [original spec](../../original-spec.md) screens 4–6, "Dead state", "Logging level", the `nominations`, `votes`, `day_abilities`, `deaths`, `seats`, `games` tables; Trouble Brewing rules for the Slayer, Virgin, Saint, Mayor and Scarlet Woman.

## Rulings made while writing this plan (recorded in the design doc by Task 8)

1. **The vote threshold** is half the living players, rounded up, counted when the nomination is made.
   - **On the block:** the highest vote count that meets its threshold. A tie for the highest means nobody is on the block.
   - The app keeps `on_the_block` correct on every nomination of the day after each change.
2. **Nomination rules are enforced** (`BAD_REQUEST` with a plain reason):
   - the nominator is alive and hasn't nominated today;
   - the nominee hasn't been nominated today.
   - The nominee can be dead, as the rules allow. The ST can delete a nomination that hasn't been executed.
3. **One execution per day.** A Virgin trigger counts as that day's execution (cause `virgin_trigger`), and the Undertaker reads it as an execution. Executing a dead nominee marks the nomination executed but adds no death.
4. **Poison lasts through the day.** "Poisoned today" in `D<k>` means a `poisoned` status effect from `N<k>`. The Drunk never works.
5. **Pre-fills the ST confirms or changes** (the spec: "the ST always makes the calls"):
   - **Slayer:** hits only if the shooter's real character is the Slayer, is healthy and hasn't shot before, and the target's real character is a Demon. A Recluse target raises "registration possible".
   - **Virgin:** triggers on the Virgin's first nomination of the game if the Virgin is healthy and the nominator's real character is a Townsfolk. A Spy nominator raises "registration possible".
   - **Scarlet Woman:** takes over when the Demon dies by day, if she is alive and healthy and 5 or more players were alive just before that death.
6. **The win suggestion** is shown as a banner and never ends the game by itself. In order:
   1. No living Demon → good. The reason is `demon_executed` / `demon_killed_by_slayer` from the Demon's death cause, otherwise `other`.
   2. The Saint executed today while healthy → evil, `saint_executed`.
   3. Two or fewer alive with a living Demon → evil, `final_two`.
   4. During the day: 3 alive, a living healthy Mayor, and no execution yet → a hint, not a win: "If the day ends with no execution, good wins (Mayor)."
7. **Ending the game** sets `status 'ended'`, plus:
   - `ended_at`, `winning_team`, `win_reason`, `notes`;
   - `final_day` (the last day number reached);
   - `final_alive_count`;
   - each seat's `final_character_id`, `final_alignment` and `survived`.

   Phones show "Game over" and the winning team (public at the table anyway). No characters are revealed on phones.
8. **Phones show death only when it's public.**
   - During the day, from `is_alive`.
   - At night, from the dusk snapshot (`alive_at_dusk`), so a kill confirmed mid-night never shows early.
   - The line reads "You are dead · ghost vote ready" or "You are dead · ghost vote used".
   - The shared screens otherwise stay identical.
9. **Ghost votes:**
   - At the full logging level, a dead player's yes vote is recorded with `was_ghost_vote` and sets `seats.ghost_vote_used`. A second ghost vote by the same player → `BAD_REQUEST`.
   - At the light level, the ST toggles "ghost vote used" on the dead seat in the grimoire.
   - Re-entering a nomination's votes first undoes the ghost votes it had recorded.
10. **Undo.** The ST can undo a death made today (execution, Slayer shot, Virgin trigger, other). Undo restores the seat and removes:
    - the death row;
    - the nomination's `executed` flag;
    - the matching `day_abilities` row;
    - any `scarlet_woman` role change from this phase.

    Night kills are changed through the Plan 3 kill box, not here.

## Global Constraints

- Everything in Plans 1–4's Global Constraints still applies.
- No player-facing response carries a character, an alignment, or anyone else's death before it is public.
- New player-facing fields:
  - `/me` gains `life: { dead: boolean; ghostVoteUsed: boolean } | null` (null in the lobby);
  - a new screen `{ screen: 'ended', displayName, winningTeam: 'good' | 'evil' }`.
- Every day action requires `status 'in_progress'` and a `D` phase, otherwise `INVALID_STATE`. Ending the game and "other" deaths work in any phase while in progress.
- Copy (exact):
  - Phone: "You are dead · ghost vote ready" / "You are dead · ghost vote used"; "Game over"; "Good wins" / "Evil wins".
  - ST hints: "Votes needed: {n}" and "On the block: {name} ({votes})".

## Review Focus

1. **On the block** recomputes correctly after a vote change, a deleted nomination, or a tie. A tie at the top means nobody is on the block (Task 1, Task 2).
2. **A second execution in one day is refused**, including after a Virgin trigger. Undoing an execution makes executing possible again (Task 3).
3. **A confirmed kill at night never makes a phone show "dead" before dawn.** During the day an execution shows at once (Task 5).
4. **The Scarlet Woman takeover:** her seat becomes the Imp, the end-game suggestion is no longer "good wins", and her next dusk prompt says "You are now the Imp" (Plan 3's path, now fed by real data) (Task 3).
5. **After the game ends,** Dusk, Dawn, nominations, sending info and prompts are all refused, and every phone shows the result (Task 4).

---

### Task 1: Day rules

**Files:**
- Create: `src/lib/rules/day.ts`, `src/lib/rules/day.test.ts`.

**Interfaces (produces):**
```ts
export interface DaySeat { seatId: string; seatNumber: number; characterId: string; alive: boolean; poisoned: boolean }
export function voteThreshold(aliveCount: number): number;                 // Math.ceil(alive / 2)
export function onTheBlock(noms: { id: string; voteCount: number; threshold: number }[]): string | null;
export function slayerShot(shooter: DaySeat, target: DaySeat, slayerUsed: boolean): { hit: boolean; registrationPossible: boolean };
export function virginTrigger(virgin: DaySeat, nominator: DaySeat, virginNominatedBefore: boolean): { triggers: boolean; registrationPossible: boolean };
export function scarletWomanTakes(seats: DaySeat[], deadDemonSeatId: string, aliveBeforeDeath: number): string | null; // her seat id
export type WinReason = 'demon_executed' | 'demon_killed_by_slayer' | 'final_two' | 'saint_executed' | 'mayor_win' | 'other';
export interface WinSuggestion { team: 'good' | 'evil'; reason: WinReason }
export function suggestWin(input: {
  seats: DaySeat[];
  isDay: boolean;
  demonDeathCause: string | null;      // cause of the most recent Demon death, if no Demon is alive
  saintExecutedToday: { poisoned: boolean } | null;
  executedToday: boolean;
}): { win: WinSuggestion | null; mayorHint: boolean };
```
"Healthy" means not poisoned, and the real character isn't the Drunk. A Demon or Minion is identified by its real character's team.

- [ ] Tests:
  - **Threshold:** 5 → 3, 6 → 3, 7 → 4.
  - **`onTheBlock`** (Review Focus 1):
    - the highest count that meets its threshold;
    - a count below threshold → null;
    - a tie at the top → null;
    - a tie below the top doesn't matter.
  - **Slayer:**
    - a healthy Slayer on the Imp → hit;
    - a poisoned Slayer → miss;
    - a second shot → miss;
    - the Drunk who thinks they're the Slayer → miss;
    - on the Recluse → miss with `registrationPossible`;
    - a non-Slayer shooter → miss.
  - **Virgin:**
    - a Townsfolk nominator → triggers;
    - an Outsider or Minion nominator → no trigger;
    - a Spy nominator → no trigger with `registrationPossible`;
    - a poisoned Virgin → no trigger;
    - already nominated before → no trigger.
  - **Scarlet Woman:**
    - takes over with 5 alive before the death;
    - not with 4;
    - not when poisoned;
    - not when dead.
  - **`suggestWin`:**
    - each rule above, in order;
    - the Demon executed while the Scarlet Woman has taken over (she's now the living Imp) → null;
    - the Mayor hint only by day, with 3 alive and no execution.
- [ ] Fail, implement, pass. Commit `feat: day rules — threshold, block, slayer, virgin, scarlet woman, win`.

### Task 2: Nominations and votes

**Files:**
- Create: `src/server/day.ts`, `src/server/day.test.ts`.
- Modify: `src/server/night.ts` (`executedToday` also counts `virgin_trigger`; export `poisonedOnDay(tx, gameId, day): Promise<Set<string>>` (seat ids)).

**Interfaces (produces):**
```ts
export interface NominationView {
  id: string; nominatorSeatId: string; nomineeSeatId: string; voteCount: number; threshold: number; aliveCount: number;
  onTheBlock: boolean; executed: boolean; yesSeatIds: string[] | null;   // null at the light logging level
  virgin: { triggers: boolean; registrationPossible: boolean; recorded: 'virgin_triggered' | 'no_effect' | null } | null;
}
export interface DayView {
  phase: string; aliveCount: number; threshold: number; loggingLevel: 'light' | 'full';
  diedLastNightSeatIds: string[]; nominations: NominationView[];
  deathsToday: { deathId: string; seatId: string; cause: string }[];
  executionDone: boolean; poisonedSeatIds: string[]; slayerUsedSeatIds: string[];
}
export async function dayView(db: Db, gameId: string): Promise<DayView | null>;   // null unless in progress in a D phase
export async function addNomination(db: Db, gameId: string, nominatorSeatId: string, nomineeSeatId: string): Promise<Rings & { nominationId: string }>;
export async function setVotes(db: Db, gameId: string, nominationId: string, input: { count: number } | { yesSeatIds: string[] }): Promise<Rings>;
export async function deleteNomination(db: Db, gameId: string, nominationId: string): Promise<Rings>;
export async function setLoggingLevel(db: Db, gameId: string, level: 'light' | 'full'): Promise<Rings>;
export async function setGhostVote(db: Db, gameId: string, seatId: string, used: boolean): Promise<Rings>;
```
- `addNomination` stores `vote_count 0`, `alive_count`, and `threshold_needed = voteThreshold(alive)`.
- `setVotes`:
  - `{count}` is for the light level: 0..alive + dead-with-ghost-vote, otherwise `BAD_REQUEST`.
  - `{yesSeatIds}` is for the full level: each voter must be alive, or dead with an unused ghost vote. It writes `votes` rows: yes for those listed, no for every other eligible voter. It sets `vote_count`, and the ghost votes per Ruling 9.
  - After any change, it recomputes `on_the_block` for the day with `onTheBlock`.
- Every action rings only the ST; phones don't change during the day except through deaths (Task 3).

- [ ] Tests (8-player game, played to `D1` with `startedGame` → dusk → dawn):
  - **A nomination:** threshold 4 with 8 alive.
  - **Refused nominations** (`BAD_REQUEST`): the same nominator twice; the same nominee twice; a dead nominator.
  - **Votes** (**Review Focus 1**):
    - set 4 → on the block;
    - a second nomination set to 5 → it takes the block;
    - set to 4 → a tie with the first, so nobody;
    - delete it → the first is back on the block.
  - **The full logging level:**
    - with yes voters including a dead seat: `vote_count` matches, one `votes` row per eligible voter, the dead voter has `was_ghost_vote`, and `seats.ghost_vote_used` is true;
    - re-entering the votes without that voter → `ghost_vote_used` is false again;
    - a dead voter whose ghost vote is used → `BAD_REQUEST`.
  - **`setGhostVote` and `setLoggingLevel`** persist.
  - **`dayView`:** `diedLastNightSeatIds` lists the night-2 victim.
- [ ] Fail, implement, pass. Commit `feat: nominations and votes`.

### Task 3: Executions, Slayer, Virgin, other deaths, undo

**Files:**
- Modify: `src/server/day.ts`, `src/server/day.test.ts`.

**Interfaces (produces):**
```ts
export async function execute(db: Db, gameId: string, nominationId: string, opts: { scarletWomanTakesOver: boolean }): Promise<Rings>;
export async function recordSlayerShot(db: Db, gameId: string, input: { shooterSeatId: string; targetSeatId: string; hit: boolean; scarletWomanTakesOver: boolean }): Promise<Rings>;
export async function recordVirgin(db: Db, gameId: string, nominationId: string, triggered: boolean): Promise<Rings>;
export async function markDeath(db: Db, gameId: string, seatId: string): Promise<Rings>;   // cause 'other', any phase
export async function undoDeath(db: Db, gameId: string, deathId: string): Promise<Rings>;
```
- **`execute`:**
  - Only for a nomination that is `onTheBlock` and not executed, and only if no execution happened today; otherwise `INVALID_STATE`.
  - It marks the nomination executed. If the nominee is alive, it adds a death (`execution`, `caused_by` null) and updates the seat (`is_alive`, `died_in_phase`, `death_cause`).
- **`recordSlayerShot`:**
  - It inserts `day_abilities` (`player` = shooter, `character_id 'slayer'`, `target`, `result` `slayer_hit` / `slayer_miss`).
  - On a hit against a living target, it adds a death `slayer_shot` with `caused_by` = shooter.
- **`recordVirgin`:** for a nomination whose nominee is the Virgin and has no Virgin record yet. It inserts `day_abilities` (`player` = Virgin, `character_id 'virgin'`, `target` = nominator, `result virgin_triggered` / `no_effect`). Triggered → the nominator dies (`virgin_trigger`); this is today's execution, refused if one already happened.
- **Scarlet Woman (any Demon death by day):** with `scarletWomanTakesOver`, check `scarletWomanTakes(...)` returns her seat, otherwise `BAD_REQUEST`. Then insert `role_changes` (`scarlet_woman`, `scarletwoman` → `imp`, `evil` → `evil`) and set her seat to `imp`.
- **The ring:** every death rings every seat and the ST, because the phones' dead line changes.

- [ ] Tests:
  - **Execution:**
    1. Execute the one on the block → dead, death `execution`, nomination executed.
    2. A second `execute` → `INVALID_STATE` (**Review Focus 2**).
    3. `undoDeath` → alive again, and executing is allowed again.
  - **Virgin:** a Washerwoman nominates the Virgin. `recordVirgin(true)` → the Washerwoman is dead (`virgin_trigger`), a `day_abilities` row exists, and `execute` is now refused. `executedToday` for the next night is true (the Undertaker wakes).
  - **Slayer hit on the Imp,** without the Scarlet Woman → the Imp is dead (`slayer_shot`), and `day_abilities` says `slayer_hit`.
  - **Scarlet Woman takeover** (**Review Focus 4**, needs 5+ alive): the Imp executed with `scarletWomanTakesOver` →
    - her seat's `current_character_id` is `imp`;
    - there's one `role_changes` row with cause `scarlet_woman`;
    - after `openNight`, her prompt header is "You are now the Imp".
  - **Takeover refused:** with only 4 alive → `BAD_REQUEST`.
  - **`markDeath` at night** → cause `other`; `undoDeath` restores the seat.
- [ ] Fail, implement, pass. Commit `feat: executions, slayer, virgin, scarlet woman and deaths`.

### Task 4: End of game

**Files:**
- Create: `src/server/endGame.ts`, `src/server/endGame.test.ts`.
- Modify:
  - `src/server/phone.ts`: the `ended` screen; `life` on in-progress screens per Ruling 8.
  - `src/server/stView.ts`: `day: DayView | null`; `end: { suggestion: WinSuggestion | null; mayorHint: boolean; result: { team, reason, notes } | null }`.
  - `src/app/api/games/[gameId]/me/route.ts`: no change in shape beyond what `phoneView` returns.

**Interfaces (produces):**
```ts
export async function winSuggestion(db: Db, gameId: string): Promise<{ win: WinSuggestion | null; mayorHint: boolean }>;
export async function endGame(db: Db, gameId: string, input: { winningTeam: 'good' | 'evil'; winReason: WinReason; notes: string | null }): Promise<Rings>;
```
- `endGame` is valid while `in_progress`, otherwise `INVALID_STATE`. It writes everything in Ruling 7, closes open prompts, ends the current phase, logs `game_ended`, and rings everyone.
- `final_day` is the number of the last `D` phase reached (0 if none).

- [ ] Tests:
  - **Win suggestions:**
    - the Imp executed (no Scarlet Woman) → `{good, demon_executed}`;
    - the Saint executed → `{evil, saint_executed}`;
    - down to 2 alive by `markDeath` → `{evil, final_two}`.
  - **`endGame`:** `games` has every field; seats have `final_*` and `survived`; every `phoneView` is `{screen:'ended', winningTeam:'good'}`; a second `endGame` → `INVALID_STATE`.
  - **After the end** (**Review Focus 5**), each is refused with `INVALID_STATE`: `openNight`, `dawn`, `addNomination`, `sendInfo`; `submitPrompt` → `PROMPT_CLOSED`.
  - **Phone life** (**Review Focus 3**):
    - on N2, after `confirmKill` on the Chef, the Chef's `phoneView.life.dead` is still false;
    - after `dawn` it's true, with `ghostVoteUsed` false;
    - after `setGhostVote(true)`, `ghostVoteUsed` is true.
- [ ] Fail, implement, pass. Commit `feat: end of game, and phones show death and the result`.

### Task 5: API routes

**Files:**
- Create, under `src/app/api/games/[gameId]/st/`, all POST with `requireStoryteller`, ringing after commit:
  - `nominate` `{nominatorSeatId, nomineeSeatId}` → `{ ok, nominationId }`
  - `votes` `{nominationId, count?} | {nominationId, yesSeatIds?}`
  - `nomination-delete` `{nominationId}`
  - `execute` `{nominationId, scarletWomanTakesOver}`
  - `slayer` `{shooterSeatId, targetSeatId, hit, scarletWomanTakesOver}`
  - `virgin` `{nominationId, triggered}`
  - `death` `{seatId}`
  - `death-undo` `{deathId}`
  - `ghost-vote` `{seatId, used}`
  - `logging` `{level}`
  - `end` `{winningTeam, winReason, notes}`
- Modify: `src/server/http.ts`, adding `votesInput(v)` (exactly one of `count` / `yesSeatIds`), with tests.

- [ ] `http.test.ts`: `votesInput` accepts each form, and rejects both together or neither. Lint and tsc clean. Commit `feat: day and end-game API routes`.

### Task 6: Phone UI

**Files:**
- Modify:
  - `src/components/phone/SharedScreen.tsx`: an optional `life` prop renders one small line under the name.
  - `src/app/play/[gameId]/PlayerPhone.tsx`: passes `life`; renders the `ended` screen (Sigil, "Game over", "Good wins" / "Evil wins" in azure/blood).

- [ ] Lint, tsc, build clean. Commit `feat: phones show death, ghost vote and the result`.

### Task 7: ST UI — Day panel, End game panel, grimoire toggles

**Files:**
- Create: `src/app/st/[gameId]/DayPanel.tsx`, `src/app/st/[gameId]/EndGamePanel.tsx`.
- Modify: `src/app/st/[gameId]/StGame.tsx`, `src/app/st/[gameId]/types.ts`.

**`DayPanel`** (rendered when `view.day`), with the existing Night panel kept for its Dusk button:
- **Header:** "Day {n}", "{alive} alive · Votes needed: {threshold}", and a Light/Full logging toggle.
- **"Died last night":** names.
- **New nomination:** nominator `Select` (living players who haven't nominated), nominee `Select` (not yet nominated), "Nominate".
- **Each nomination row:**
  - "{nominator} → {nominee}";
  - the votes: a −/+ stepper at the light level; at the full level, a wrap of voter chips (living players, plus dead ones with an unused ghost vote, marked †) with "Save votes";
  - an "On the block" badge;
  - "Delete" (with confirm, unless executed);
  - the Virgin box when `virgin`: the suggestion text, then "Virgin triggers: {nominator} is executed" or "No effect".
- **"Execute {name}":** the primary button when someone is on the block and no execution happened yet. If the nominee is the Demon and the Scarlet Woman can take over, a checkbox "Scarlet Woman becomes the Imp" (pre-ticked from `scarletWomanTakes` computed in the browser from the grimoire).
- **Slayer shot:** shooter and target `Select`s. A live preview from `slayerShot` (with `poisonedSeatIds`/`slayerUsedSeatIds`), a hit/miss toggle pre-set to it, the Scarlet Woman checkbox as above, and "Record shot".
- **"Deaths today":** each with "Undo". Plus "Mark a death (other cause)": a seat `Select` and a button.

**`EndGamePanel`** (any phase while in progress):
- A banner when `end.suggestion` ("Good wins: the Demon was executed. End the game?"), or the Mayor hint.
- A team toggle, a reason `Select` (all `WinReason`s with plain labels), notes `Input`, and "End game" (with confirm). Pre-set from the suggestion.
- Once ended: the result summary, the grimoire stays visible, and every action control is hidden.

**Grimoire:** dead seats get a "Ghost vote: ready / used" toggle.

- [ ] Lint, tsc, build clean. Commit `feat: storyteller day log and end game`.

### Task 8: Smoke, docs, browser

**Files:**
- Modify:
  - `scripts/smoke.ts`: after night 2's dawn: a nomination of the Imp, votes to the threshold, on the block, execute. Then the win suggestion is `good/demon_executed`, end the game, and every phone is `ended` with `winningTeam 'good'`. Then Dusk is refused.
  - `README.md` ("What works today").
  - The design doc: §9d "Plan 5 rulings" (Rulings 1–10).
- [ ] Smoke → `SMOKE PASSED`. Full suite, lint, tsc, build clean.
- [ ] Browser check:
  - ST at desktop size: nominate, votes, block, execute, the win banner, end game;
  - phone at 375×812: the dead line, then "Game over".
- [ ] Commit `test: smoke plays to the end of the game; docs: Plan 5 rulings`.

## Roadmap after this plan

- **Plan 6:** the stats page per group, the merge tool, and a CSV export (zip).
- **Plan 7:**
  - README polish and Vercel deploy;
  - Playwright full-game test;
  - re-running the race tests against real Postgres.
