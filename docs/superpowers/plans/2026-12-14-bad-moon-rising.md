# Bad Moon Rising (Release 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add all 25 Bad Moon Rising (BMR) characters to the any-script engine, fully automated to
the Trouble Brewing (TB) standard, hidden behind `playable: false` until the group has play-tested it.

**Architecture:** Release 1 gave every character a module with hooks. This release adds the engine
features BMR needs: effects that last across phases, a generic night *step* (any module's `resolve`
gives a pre-fill the ST confirms, with "out of date" marking), a death pipeline that every
protection runs through, new prompt shapes and the Lunatic's waiting prompt, new info types, an
execution pipeline, and the Mastermind's extra day. Each engine task brings the BMR characters that
first need it, so every engine feature is tested through real characters. TB keeps its own kill box
and must play exactly as before (the golden master proves it).

**Tech Stack:** Next.js 16, TypeScript, Postgres (Supabase; PGlite in tests), Vitest 4, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-12-bad-moon-rising-design.md` (this plan is its release 2).
Built on branch `worktree-any-script-engine` (release 1, commit 4d53594 or later): start a new
branch `bmr` from its tip. Any fix release 1 needs after it goes live is merged into `bmr`.

## Global Constraints

- Next.js 16 has breaking changes: read the guide in `node_modules/next/dist/docs/` before touching any Next code (`AGENTS.md`).
- No change to how TB plays: the golden master snapshots stay byte-for-byte unchanged, and the TB server-route and browser tests keep their expectations.
- BMR stays `playable: false` for the whole plan. Making it playable is the user's call after a group playtest (spec §8.4), not a task here.
- `ALLOW_UNRELEASED_SCRIPTS=1` / `NEXT_PUBLIC_ALLOW_UNRELEASED_SCRIPTS=1` are set only in tests, the safe in-memory dev server and the e2e server, never in production code paths or `.env` files.
- No official card text anywhere: ability summaries, prompts, hints and info sentences are in our own words.
- Before writing a character's tests, read its page on the official wiki (`https://wiki.bloodontheclocktower.com/<Name>`, "How to Run" and the examples). Where this plan or the spec disagrees with the official rules, the rules win: record the difference in the task report.
- The Storyteller confirms every result; the app suggests, it never decides alone.
- Pre-fills are deterministic: never `Math.random` in a pre-fill. "Random" pre-fills use `seededPick` (Task 3), seeded by game id + phase + seat id, so the same night always gives the same pre-fill.
- No character name in quoted form in `src/lib/rules`, `src/server` or `src/app/api` (the guard test), and from Task 13 in `src/app` too. Characters are found through module hooks and flags.
- Migrations must be safe while the old code still runs: add tables, columns, enum values and wider checks only; never rename or drop a column; never edit an existing migration file. A new enum value is never used in the migration file that adds it.
- New tables get RLS enabled, `revoke all ... from anon, authenticated`, and grants to `service_role` only.
- Every player action stays a server route; phones never touch the database.
- `npm run dev` uses the real database. Check the app only on the safe in-memory dev server (`npx next dev -p 3100` with `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` set to empty strings, plus the two ALLOW flags above).
- The user's file rules: never delete a file without asking them first; touch only files this plan names (say so before changing any other); list every file created, changed or deleted at the end.
- Commit on the `bmr` branch only; never push or merge without the user's go-ahead (`main` deploys to the live app).

## Rules decisions (checked on the official wiki, 2026-12-14)

These correct or settle the spec. Task 2 writes them into the spec.

- **Mastermind:** on the extra day, if nobody is executed, **good** wins (the spec said evil).
- **Minstrel:** everyone else, dead players included, is drunk until **dusk of the next day**.
- **Innkeeper:** may choose themself.
- **Po:** the first night (the Po does not wake) does not count as "chose no-one".
- **Chambermaid:** counts only players who woke tonight to use their own ability (a real prompt, or their own info). Minion/Demon info wakes and wakes caused by another player's ability (an exorcised Demon) do not count.
- **Zombuul:** while registering as dead they count as dead publicly (can't nominate, vote once with a ghost vote, vote threshold), but as alive for the "two players left" evil win.
- **Lunatic dead:** the wiki is silent. Ruling: a dead Lunatic does not wake, like every dead player, so the Demon's prompt does not wait (the spec said it still picks).
- **Pukka dies:** the wiki is silent. Ruling: the poison needs a live Pukka, and a dead Pukka's victim does not die.
- **Mastermind poisoned when the Demon is executed:** the wiki is silent. Ruling: no extra day (a poisoned ability does nothing).

## Night order (official night sheet, BMR steps only)

First night: dusk 1, minion_info 2, Lunatic 3, demon_info 4, Sailor 5, Courtier 6, Godfather 7,
Devil's Advocate 8, Pukka 9, Grandmother 10, Chambermaid 11, dawn 12.

Other nights: dusk 1, Sailor 2, Courtier 3, Innkeeper 4, Gambler 5, Devil's Advocate 6, Lunatic 7,
Exorcist 8, Zombuul 9, Pukka 10, Shabaloth 11, Po 12, Assassin 13, Godfather 14, Gossip 15,
Professor 16, Tinker 17, Moonchild 18, Grandmother 19, Chambermaid 20, dawn 21.

No night order (passive or day): Tea Lady, Pacifist, Fool, Goon, Minstrel, Mastermind.

## Review Focus

1. **The ST changes an earlier step after later ones were confirmed** (un-confirms the Innkeeper after the Demon's kill was confirmed as blocked): the Demon's step shows "out of date: check again", keeps its saved rows until re-confirmed, and dawn is refused. Test in Task 4.
2. **A TB night running across the deploy** (kill confirmed by release-1 code, no `prefill_key`): never shows "out of date" and dawn is never blocked. TB's kill box never takes part in out-of-date marking. Test in Task 4.
3. **Two abilities landing on one seat in one night**: the Goon chosen by two players (only the first is drunk), the Pukka's previous victim made safe by the Innkeeper, a Tea Lady neighbour picked by the Assassin. Tests in Tasks 5, 8 and 9.
4. **The Lunatic's wait racing the ST**: the ST releases the Demon's prompt by hand and then the Lunatic submits, or the Demon's phone is open when the release happens. There is exactly one release, the header is right, and the Demon can submit once. Test in Task 7.
5. **Undo in the day after a reaction**: undoing an execution that the Minstrel, Mastermind, Fool or Pacifist reacted to removes their effects, the `used` mark, the survival row and the extra-day banner. Test in Task 10.

---

## File structure

```
src/data/characters/bad-moon-rising.json          (create: script + 25 characters, playable false)
supabase/migrations/20261214000001_bmr_engine.sql (create: enum values, columns, wider checks)
supabase/migrations/20261214000002_seed_bad_moon_rising.sql (create: generated by npm run seed:gen)
src/lib/characters/
  types.ts                 (modify: ActionType values, prompt fields)
  abilities/
    types.ts               (modify: new hooks and types; see each task's Interfaces)
    registry.ts            (modify: import the bmr modules; duplicate-id throw)
    effects.ts             (create: effect lifetimes, phase helpers)
    state.ts               (create: buildNightState, the night as it stands before each step)
    execution.ts           (create: what an execution does)
    bmr/<id>.ts            (create: 25 modules)
    bmr/*.test.ts          (create: one test file per task's group)
src/lib/rules/seeded.ts    (create: deterministic picks)
src/lib/rules/             (modify: prompts, info, infoHelpers, day, setup, draw, validateSetup, nightChecklist)
src/server/effects.ts      (create: load the effects active in a phase)
src/server/                (modify: night, nightSt, nightPhone, nightInfo, steps, day, endGame, setup)
src/app/api/games/[gameId]/st/{step,step-undo,release,gossip,moonchild}/route.ts (create)
src/app/st/[gameId]/StepBox.tsx (create), NightPanel/DayPanel/InfoBox/EndGamePanel/StGame (modify)
src/app/play/[gameId]/PlayerPhone.tsx, src/app/table/[roomCode]/TableScreen.tsx (modify)
```

## Character → task

| Character | Tasks | Character | Tasks |
|---|---|---|---|
| Grandmother | 6 (N1 info), 9 (dies with grandchild) | Goon | 9 |
| Sailor | 4 (resolve), 5 (can't die) | Lunatic | 6 (fake info), 7 (wait), 9 (acts), 12 (setup) |
| Chambermaid | 6 (info), 7 (prompt) | Tinker | 9 |
| Exorcist | 7 | Moonchild | 9 (night), 10 (pick) |
| Innkeeper | 4 (resolve), 5 (safe) | Godfather | 6 (info), 9 (kill), 12 (setup) |
| Gambler | 7 | Devil's Advocate | 5 (resolve), 7 (prompt), 10 (execution) |
| Gossip | 9 (night), 10 (day) | Assassin | 5 (resolve), 7 (prompt) |
| Courtier | 7 | Mastermind | 10 (trigger), 11 (win) |
| Professor | 7 | Zombuul | 8, 11 |
| Minstrel | 10 | Pukka | 8 |
| Tea Lady | 5 | Shabaloth | 8 |
| Pacifist | 10 | Po | 7 (prompt), 8 (resolve) |
| Fool | 5 | | |

---

### Task 1: Release-1 carry-overs

Leftovers from release 1's reviews that BMR would trip over. No change to TB behaviour.

**Files:**
- Modify: `src/lib/characters/abilities/{types,registry}.ts`, `tb/{poisoner,monk,butler,imp}.ts`, `src/server/{night,steps,setup}.ts`, `src/lib/rules/{kill,nightFacts}.ts`, `docs/data-dictionary.md`
- Test: `src/lib/characters/abilities/registry.test.ts`, `src/server/steps.test.ts`, `src/server/setup.test.ts`, `src/server/night.test.ts`

**Interfaces:**
- Produces:
  - `CharacterModule.autoEffect?: { effect: EffectKind; needsLiveSource: boolean }`: declared by Poisoner (`poisoned`, true), Monk (`protected`, false), Butler (`master`, false). Replaces probing `resolveAuto` with made-up actions in `night.ts`.
  - `moduleOrNull(characterId: string): CharacterModule | null`, exported from `registry.ts`; the copies in `night.ts`, `kill.ts` and `nightFacts.ts` go.
  - `Resolution.abilityWorked: boolean` and `Resolution.roleChangeCause: 'starpass' | 'scarlet_woman' | 'ability'`; `applyResolution` writes these instead of inferring them from the outcome and death causes. The Imp sets them.
  - The registry throws `Duplicate ability module "<id>"` when two modules share an id.

- [ ] **Step 1: Write the failing tests**
  - `registry.test.ts`: "every module with resolveAuto declares autoEffect"; "a duplicate id throws" (call the exported list-builder with two modules of one id).
  - `steps.test.ts`: "undoing a revival restores the seat from its own latest death, not one the same step wrote". A step with a death and a revival of different seats, undone, leaves both seats as before.
  - `setup.test.ts`: "3–4 player game with no Outsider shifter saves outsider_shift 0" (R13: 0 when no character in play can shift, null only when unknown).
  - `night.test.ts`: "dawn poison fallback names the poison's own source". Two `poisoned` effects from different sources: each `was_poisoned` row follows its own source (R13c).
- [ ] **Step 2: Run them:** `npx vitest run --configLoader runner src/lib/characters/abilities/registry.test.ts src/server/steps.test.ts src/server/setup.test.ts src/server/night.test.ts`. Expected: the four new tests FAIL.
- [ ] **Step 3: Implement** the interfaces above. In `undoStep`, delete the step's deaths before working out each revived seat's latest death. Fix `docs/data-dictionary.md` line 78 (R13) and the day Demon-kill note near line 101 (R13b).
- [ ] **Step 4: Run** `npm test`. Expected: all PASS; `git diff --stat src/test/golden/__snapshots__` is empty.
- [ ] **Step 5: Commit** `refactor: release-1 carry-overs before Bad Moon Rising`.

### Task 2: Schema, BMR data and stub modules

**Files:**
- Create: `supabase/migrations/20261214000001_bmr_engine.sql`, `src/data/characters/bad-moon-rising.json`, `supabase/migrations/20261214000002_seed_bad_moon_rising.sql` (generated), `src/lib/characters/abilities/bmr/<id>.ts` ×25
- Modify: `src/lib/characters/{types,index}.ts`, `src/lib/characters/abilities/registry.ts`, `docs/superpowers/specs/2026-12-12-bad-moon-rising-design.md` (the rules decisions above). Migrations load by file name (`applyMigrations` in `src/server/db.ts`), so no list to edit.
- Test: `src/server/anyScriptSchema.test.ts`, `src/lib/characters/abilities/registry.test.ts`, `src/lib/characters/badMoonRising.test.ts` (create)

**Interfaces:**
- Produces:
  - `ActionType` gains `'choose_character'` (Courtier) and `'choose_player_and_character'` (Gambler); the DB `action_type` enum gains both.
  - `Character` gains optional JSON-only fields, not stored in the DB (like `playable`, ruling R4):
    - `promptTargets?: 'any' | 'alive' | 'dead'`: default `'any'`, today's behaviour. Professor `'dead'`; Sailor, Chambermaid, Innkeeper, Exorcist, Devil's Advocate and the four Demons `'alive'`.
    - `promptOptional?: boolean`: default `false`. Courtier, Professor, Assassin and Po are `true`.
  - Script `bad-moon-rising`, edition `bmr`, `playable: false`, with the night order above. `minion_info` and `demon_info` have `minPlayers: 7`, as in TB.
  - Modules `bmr/<id>.ts` export `{ id }` only (behaviour comes in later tasks). Ids: `grandmother sailor chambermaid exorcist innkeeper gambler gossip courtier professor minstrel tealady pacifist fool goon lunatic tinker moonchild godfather devilsadvocate assassin mastermind zombuul pukka shabaloth po`.

Migration `20261214000001_bmr_engine.sql` contents (all `add ... if not exists`):
- enum values: `action_type` + `choose_character`, `choose_player_and_character`; `day_ability_result` + `execution_survived`, `gossip_true`, `gossip_false`, `gossip_unsure`, `moonchild_pick`.
- `night_prompts`: drop the check `night_prompts_choose_count_check` and add `check (choose_count between 0 and 3)` (a wider check: old rows and old code still pass). Add `optional boolean not null default false`, `choose_character boolean not null default false`, `targets_must_be text not null default 'any' check (targets_must_be in ('any','alive','dead'))`, `not_seat_ids uuid[] not null default '{}'`, `waits_for_seat_id uuid references seats (id)`, `released_at timestamptz`.
- `night_actions`: `target_3_id uuid references players (id)`, `target_character_id text references characters (id)`, `prefill_key text`.
- `info_given`: `step_action_id uuid references night_actions (id)`.

- [ ] **Step 1: Write the failing tests**
  - `anyScriptSchema.test.ts`: "bmr engine columns exist". Assert each column above in `information_schema.columns`; `choose_count` 0 and 3 insert, and 4 is refused.
  - `badMoonRising.test.ts`:
    - 25 characters with team counts 13/4/4/4.
    - Every night order matches the lists above.
    - Every choosing character has a `promptTitle`.
    - No `abilityText` is empty.
    - `getScript('bad-moon-rising').playable === false`.
    - `playableScriptIds()` excludes it unless the ALLOW flag is set.
  - `registry.test.ts`'s "every character has a module" now covers BMR (no change to the test needed if it loops over all scripts; otherwise extend it).
- [ ] **Step 2: Run them.** Expected: FAIL (no migration, no JSON).
- [ ] **Step 3: Write the migration; write `bad-moon-rising.json`** with names, teams, alignments, night orders, `actionType`, `canTargetSelf`, prompt titles, `wake: 'dusk'`, ability summaries and ST hints, all in our own words. Generate the seed: `npm run seed:gen -- bad-moon-rising supabase/migrations/20261214000002_seed_bad_moon_rising.sql`. Add the 25 stub modules to the registry.
- [ ] **Step 4: Edit the spec** with the "Rules decisions" section of this plan (one paragraph per item, marked "corrected 2026-12-14").
- [ ] **Step 5: Run** `npm test` and `npm run test:pg`. Expected: all PASS; the golden master is unchanged; the guard test passes.
- [ ] **Step 6: Commit** `feat: Bad Moon Rising data, schema and stub modules (not playable)`.

### Task 3: Effects over time and the night state builder

**Files:**
- Create: `src/lib/characters/abilities/{effects,state}.ts`, `src/lib/rules/seeded.ts`, `src/server/effects.ts`, tests `effects.test.ts`, `state.test.ts`, `seeded.test.ts`, `src/server/effects.test.ts`
- Modify: `src/lib/characters/abilities/{types,health}.ts`, `src/server/night.ts` (`poisonedOnDay` uses `effectActiveIn`), `src/lib/rules/day.ts` + `src/server/day.ts` (day health from effects)

**Interfaces:**
- Consumes: `moduleOrNull`, `autoEffect` (Task 1).
- Produces:
  - `ActiveEffect` gains `endsPhase?: string | null` (default null) and `needsHealthySource?: boolean`: the effect holds only while its source seat is healthy (the Innkeeper's protection).
  - `effects.ts`:
    - `PERMANENT_EFFECTS: readonly EffectKind[] = ['used', 'grandchild', 'appears_dead', 'red_herring']`.
    - `phaseRank(phase: string): number`, moved here from `endGame.ts`.
    - `dayOf(night: number): string` (`3` → `'D3'`) and `nightAfter(phase: string, nights: number): string`.
    - `effectActiveIn(e: { phase: string; effect: EffectKind; endsPhase: string | null }, phase: string): boolean`. Permanent kinds are always active. With an `endsPhase`, the effect is active from `e.phase` through `endsPhase`. With null, it is active in `e.phase` only, except that `poisoned` written at night `n` also holds through day `n` (today's TB rule).
  - `seeded.ts`: `seededPick<T>(seed: string, items: readonly T[]): T` (a stable hash of the seed, never `Math.random`).
  - `src/server/effects.ts`: `loadActiveEffects(tx: Db, gameId: string, phase: string): Promise<ActiveEffect[]>`: the `status_effects` rows active in `phase`, as `ActiveEffect`s.
  - `state.ts`:
    - `NightStep { seatId: string; actingAs: string; order: number; action: ActionInput | null; confirmed: Resolution | null }`.
    - `buildNightState(input: { night: number; seats: SeatState[]; carried: ActiveEffect[]; overrides: Record<string, boolean | null>; steps: NightStep[] }, beforeIndex: number): NightState`. Starting from `carried`, it walks `steps[0..beforeIndex)` in order and adds each action's `autoEffect` (through `resolveAuto`) when the actor is healthy at that point, plus each confirmed step's effects, deaths (alive becomes false) and role changes. ST poison overrides apply as today.
    - `standingAt(state: NightState, seatId: string): { poisonedBy: string | null; worked: boolean }`.
  - `SeatState` gains `alive: boolean` (alive at this point of the night; `aliveAtDusk` stays) and uses the seat's current alignment.
  - `isHealthy` ignores an effect whose `needsHealthySource` source seat is not healthy. It looks one level deep only: no recursion.
  - `DaySeat` gains `effects: ActiveEffect[]`; day health reads it. `poisoned` stays for old callers.

- [ ] **Step 1: Write the failing tests**
  - `effects.test.ts`:
    - A Courtier-style drunk from `N2`, ending `D4`, is active in N2, D2, N3, D3, N4 and D4, and not in N5.
    - A `poisoned` row with null ends holds in N3 and D3, not N4.
    - `used` holds forever.
    - `nightAfter('N2', 1) === 'N3'`.
  - `seeded.test.ts`: the same seed gives the same pick 100 times; different seeds over 10 items give at least 2 different picks.
  - `state.test.ts`:
    - **Parity:** for every night of the golden scenarios G1–G7 (use `src/test/golden/scenarios.ts` inputs), `standingAt(buildNightState(...), seat)` equals `standingWhenActed(nightFacts(...))` for every acting seat.
    - A confirmed step's death makes later steps see `alive: false`.
    - A drunk effect from step 1 makes step 2's actor unhealthy.
  - `src/server/effects.test.ts`: rows written with `ends_phase` load in the right phases.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the interfaces above. `poisonedOnDay` and the day health in `rules/day.ts` read through `effectActiveIn` / `loadActiveEffects`, so there is one lifetime rule.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS, golden master unchanged.
- [ ] **Step 5: Commit** `feat: effects that last across phases and the night state builder`.

### Task 4: Generic night steps (Sailor, Innkeeper)

Any module with `resolve` gets a step on its checklist row. The ST sees the pre-fill, may change what its choices allow, confirms it, and can undo it. TB's Imp keeps its kill box.

**Files:**
- Create: `src/app/st/[gameId]/StepBox.tsx`, `src/app/api/games/[gameId]/st/step/route.ts`, `src/app/api/games/[gameId]/st/step-undo/route.ts`, `src/lib/characters/abilities/bmr/steps.test.ts`, `src/server/nightSteps.test.ts`
- Modify: `abilities/types.ts`, `tb/imp.ts`, `bmr/{sailor,innkeeper}.ts`, `src/server/{steps,nightSt,night}.ts`, `src/app/st/[gameId]/{NightPanel,types}.tsx|ts`

**Interfaces:**
- Consumes: `buildNightState`, `seededPick`, `effectActiveIn` (Task 3).
- Produces:
  - In `abilities/types.ts`:
    ```ts
    export type StepChoice =
      | { kind: 'death_redirect' } | { kind: 'new_demon' }
      | { kind: 'pick_drunk'; seatIds: string[] }   // which one is drunk (Sailor, Innkeeper)
      | { kind: 'may_revive'; seatIds: string[] }   // who may come back (Shabaloth)
      | { kind: 'pick_victim'; seatIds: string[] }; // the ST picks who dies (Gossip)
    export interface StepResult {
      outcome: string;
      deaths: { seatId: string; cause: DeathCause; unstoppable?: boolean }[];
      effects: { seatId: string; effect: EffectKind; endsPhase: string | null; needsHealthySource?: boolean; needsLiveSource?: boolean }[];
      revivals: string[];
      roleChanges: { seatId: string; toCharacterId: string; toAlignment: Alignment }[];
      infoFor: { seatId: string; draft: InfoDraft }[];   // info this step sends someone else at dawn
    }
    ```
    `Resolution.choices` becomes `StepChoice[]`; `Resolution` gains `infoFor` (default `[]`). The Imp's `'death_redirect'` and `'new_demon'` become the object forms.
  - `CharacterModule.stepBox?: 'kill'`: set on the Imp only, so its row keeps today's kill box. Every other `resolve` gets the generic step.
  - In `steps.ts`:
    - `prefillKey(r: StepResult): string`: canonical JSON with sorted arrays.
    - `confirmStep(db: Db, gameId: string, input: { seatId: string; result: StepResult }): Promise<Rings>`. It checks every seat is in the game and each death, effect and revival is either in the current pre-fill or allowed by one of its choices. If the seat has no action tonight (a step the ST runs alone), it creates its `night_actions` row. It writes through `applyResolution` and saves `prefill_key` from the current pre-fill.
    - `undoGenericStep(db, gameId, seatId)`.
    - `applyResolution` also writes `infoFor` rows into `info_given` (released at dawn like other info) with `step_action_id`, and `undoStep` removes them.
  - `NightRowCharacter.step: { prefill: StepResult; choices: StepChoice[]; confirmed: StepResult | null; outOfDate: boolean } | null`. `outOfDate` is true when the step is confirmed, has a `prefill_key`, and today's pre-fill key differs. Steps without a key (release-1 rows) and the kill box are never out of date.
  - Routes: `POST st/step` `{ seatId, result }` and `POST st/step-undo` `{ seatId }`, with the same auth and response pattern as `st/kill`.
  - `dawn` refuses with `INVALID_STATE` "Check the steps marked out of date" while any step is out of date. Dawn writes `was_poisoned`, `was_drunk` and `ability_worked` for every action from `buildNightState` (Task 3 parity keeps TB the same).
  - Sailor `resolve`: a `drunk` effect ending `dayOf(night)` on the target, or on the Sailor if they chose themself. Choice `pick_drunk` between `[target, sailor]`.
  - Innkeeper `resolve`: `safe` on both targets (ends this night, `needsHealthySource`), and `drunk` on one of them ending `dayOf(night)`, pre-filled with `seededPick` and changeable through `pick_drunk`.

- [ ] **Step 1: Write the failing tests**
  - `bmr/steps.test.ts` (pure):
    - The Sailor choosing Ann pre-fills Ann drunk; choosing themself pre-fills the Sailor drunk.
    - A poisoned Sailor gives outcome `poisoned_no_effect` and no effects.
    - The Innkeeper pre-fills two `safe` effects and one `drunk`, the same on every call.
  - `nightSteps.test.ts` (server, nightTestKit with `scriptId: 'bad-moon-rising'`, ALLOW flag set):
    - Confirming the Sailor's step writes one `drunk` row with `ends_phase = 'D2'` and `step_action_id`; undo removes it.
    - A result outside the pre-fill and its choices is refused with `INVALID_INPUT`.
    - **Review Focus 1:** on night 2, confirm the Sailor's step making the Innkeeper drunk, then the Innkeeper's step (pre-fill: no effect). Undo the Sailor and the Innkeeper's step shows `outOfDate: true`, its rows stay, and `dawn` is refused. Re-confirming the Innkeeper's step clears it.
    - **Review Focus 2:** a TB night whose kill was confirmed with `prefill_key` null reaches dawn; the TB kill box never reports out of date.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the server side, then `StepBox.tsx`:
  - Pre-fill shown as plain sentences ("Ann is drunk until dusk").
  - One control per choice: radio buttons for `pick_drunk`, checkboxes for `may_revive`, a select for `pick_victim`.
  - Confirm and Change (undo) buttons, and an "Out of date: check again" badge.
  - `NightPanel` renders `StepBox` for rows with `step` and the kill box for `kill` rows.
- [ ] **Step 4: Run** `npm test`, then `npm run e2e -- full-game.spec.ts`. Expected: all PASS, golden master unchanged.
- [ ] **Step 5: Commit** `feat: generic night steps with out-of-date marking (Sailor, Innkeeper)`.

### Task 5: The death pipeline (Tea Lady, Fool, Sailor, Innkeeper, Devil's Advocate, Assassin)

Every death goes through one check, by night and by day: what protects the seat, whether the death can be stopped at all, and what a stopped death leaves behind.

**Files:**
- Modify: `src/lib/characters/abilities/{types,deaths}.ts`, `tb/monk.ts`, `bmr/{tealady,fool,sailor,innkeeper,devilsadvocate,assassin}.ts`, `src/server/steps.ts`
- Test: `src/lib/characters/abilities/deaths.test.ts` (create or extend), `bmr/protection.test.ts`

**Interfaces:**
- Produces:
  - `PlannedDeath.unstoppable?: boolean`.
  - `CharacterModule.blocksDeath?(effect: ActiveEffect, death: PlannedDeath): boolean`, asked of the effect's source character:
    - Monk: a `protected` effect blocks `demon_kill` and `starpass_self_kill`. This replaces `DEMON_CAUSES`. A `protected` effect with no source (the ST's own) keeps that same rule.
    - Innkeeper: `safe` blocks any cause except `execution`.
    - Devil's Advocate: `protected` blocks `execution` only.
  - `preventsDeath` may answer `'prevented' | 'prevented_once' | 'appears_dead' | 'redirect_allowed' | null`. `'prevented_once'` makes the engine add a permanent `used` effect on the holder (the Fool). `'appears_dead'` is handled in Task 8.
  - `deathOutcome(death: PlannedDeath, state: NightState): { lands: boolean; blockedBy: string | null; extraEffects: ActiveEffect[] }`. An `unstoppable` death ignores every block and prevention. `deathBlockedBy` stays as a wrapper returning `blockedBy`. Every `resolve` that kills (Imp included) calls it.
  - Tea Lady `preventsDeath`: for either living neighbour, when both living neighbours are good (real alignment) and the Tea Lady is alive and healthy, any cause.
  - Fool `preventsDeath`: self, healthy, no `used` → `'prevented_once'`.
  - Sailor `preventsDeath`: self, healthy, any cause.
  - Devil's Advocate `resolve`: `protected` on the target, ending `dayOf(night)`, with `needsHealthySource`.
  - Assassin `resolve`: if healthy, an `ability` death with `unstoppable: true`; a permanent `used` effect on themself either way.

- [ ] **Step 1: Write the failing tests** in `bmr/protection.test.ts`:
  - The Tea Lady with two good living neighbours: a Demon kill on either is blocked. With one evil neighbour it isn't. A poisoned Tea Lady blocks nothing.
  - The Fool's first death is prevented with a `used` effect; the second lands.
  - A healthy Sailor survives a Demon kill; a drunk Sailor dies.
  - Innkeeper `safe` blocks a Demon kill and an `ability` death. If the Innkeeper is drunk from their own pick, the protection fails.
  - **Review Focus 3:** the Assassin's kill on a Tea Lady neighbour lands.
  - The Assassin on the Fool lands without using the Fool.
  - The Monk's protection still blocks the Imp (TB).
  - The Devil's Advocate's `protected` effect does not stop a Demon kill.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** `applyResolution` writes `extraEffects` (the Fool's `used`) with the step's `step_action_id`. When a step's outcome is a block, it also writes `night_actions.blocked_by_character_id` from `deathOutcome().blockedBy` (release 1 never wrote it). Add a test that a Sailor-blocked Demon kill saves `blocked_by_character_id` sailor.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS, golden master unchanged.
- [ ] **Step 5: Commit** `feat: one death pipeline for every protection`.

### Task 6: New info (Grandmother, Chambermaid, Godfather, Lunatic's fake info)

**Files:**
- Modify: `src/lib/rules/{info,infoHelpers}.ts`, `abilities/types.ts`, `src/server/nightInfo.ts`, `src/app/st/[gameId]/InfoBox.tsx`, `bmr/{grandmother,chambermaid,godfather,lunatic}.ts`
- Test: `bmr/info.test.ts`, `src/server/nightInfo.test.ts`

**Interfaces:**
- Produces:
  - `InfoDraft` gains two variants:
    - `{ type: 'characters'; characterIds: string[] }`.
    - `{ type: 'players'; playerSeatIds: string[]; characterId?: string }`.
    - The `demon_info` variant gains optional `minionSeatIds?: string[]; bluffIds?: string[]`: when present, these are shown instead of the real ones (the Lunatic).
  - `InfoContext` gains `wokeTonightSeatIds: string[]` and `effects: ActiveEffect[]`. A seat woke tonight if, earlier in tonight's checklist, it had a real dusk prompt, a triggered prompt, or info from its own character's `info` hook. Minion and Demon info do not count, and neither does any wake caused by another seat's ability.
  - `InfoHooks.onSent?(draft: InfoDraft, ctx: InfoContext): ActiveEffect[]`: effects saved with the info. Re-sending replaces the effects of the earlier unreleased send.
  - `CharacterModule.toldToDemon?: true` (Lunatic). At the `demon_info` step, the real Demon also gets a `players` info "Your <character name> is <player>" for each such seat.
  - Grandmother `info` (first night): `character` draft with `playerSeatId`, suggested by `seededPick` over good seats except the Grandmother. `onSent` gives a permanent `grandchild` effect on that seat (source grandmother).
  - Chambermaid `info`: `number`, counting how many of her two targets are in `wokeTonightSeatIds`.
  - Godfather `info` (first night): `characters`, the Outsider characters in play (real characters).
  - Lunatic `info` (first night): `demon_info` with `minionSeatIds` pre-filled by `seededPick` from non-Minion seats (as many as there are real Minions; never the Lunatic) and `bluffIds` the game's real bluffs.

- [ ] **Step 1: Write the failing tests**
  - `bmr/info.test.ts`:
    - The Grandmother's suggestion is good and stable, and its check is false for an evil player.
    - The Chambermaid counts the Sailor and Innkeeper as woken, and the exorcised Demon and a Minion-info-only Minion as not.
    - The Godfather lists exactly the Outsiders in play.
    - The Lunatic's fake info never lists the Lunatic or a real Minion.
    - Each draft renders a sentence in our own words.
  - `nightInfo.test.ts`: sending the Grandmother's info writes a `grandchild` effect; re-sending with another player moves it. The Demon gets the "Your Lunatic is …" info at the `demon_info` step.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement,** including `InfoBox` editors for `characters` (multi-select from the script), `players` (multi-select of seats) and the Lunatic's `demon_info` (seats + 3 bluffs).
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: list info, grandchild and the Lunatic's fake Demon info`.

### Task 7: Prompt shapes and the Lunatic's wait (Gambler, Courtier, Professor, Exorcist, Po, Assassin, Devil's Advocate, Chambermaid)

**Files:**
- Create: `src/app/api/games/[gameId]/st/release/route.ts`
- Modify: `src/lib/rules/prompts.ts`, `abilities/types.ts`, `src/server/{night,nightPhone,nightSt}.ts`, `src/app/api/games/[gameId]/prompt/route.ts`, `src/app/play/[gameId]/PlayerPhone.tsx`, `src/app/st/[gameId]/NightPanel.tsx`, `bmr/{gambler,courtier,professor,exorcist,po,assassin,devilsadvocate,chambermaid,lunatic}.ts`
- Test: `src/lib/rules/prompts.test.ts`, `bmr/prompts.test.ts`, `src/server/nightPhone.test.ts`, `src/server/waitingPrompt.test.ts` (create)

**Interfaces:**
- Produces:
  - `PlayerPrompt` becomes:
    ```ts
    { count: 0 | 1 | 2 | 3; optional: boolean; chooseCharacter: boolean; targets: 'any' | 'alive' | 'dead';
      notSeatIds: string[]; title: string; header: string | null; allowSelf: boolean; recordAs: 'night_action' | 'suspicion' }
    ```
    `DECOY_PROMPT` keeps its look (`count 1`, `optional false`, `chooseCharacter false`, `targets 'any'`, `notSeatIds []`).
  - `CharacterModule.prompt?(base: PlayerPrompt, ctx: PromptContext): PlayerPrompt | null`: null means the decoy (a used once-per-game ability).
    - `PromptContext { night: number; seat: SeatState; lastNight: { targetSeatIds: string[]; characterId: string | null; choseNobody: boolean } | null; used: boolean }`.
    - `lastNight` is null when the seat had no real action last night.
  - The base prompt comes from the JSON:
    - `count`: 0 for `choose_character`, 1 for `choose_one_player` and `choose_player_and_character`, 2 for `choose_two_players`.
    - `chooseCharacter` for the two character types.
    - `targets` and `optional` from `promptTargets` / `promptOptional`.
  - Hooks:
    - Exorcist and Devil's Advocate: `notSeatIds` = last night's target.
    - Po: `count: 3` when `lastNight?.choseNobody`.
    - Courtier, Professor and Assassin: null when `used`.
    - Chambermaid: `targets 'alive'`, `allowSelf false`.
  - `night_prompts` rows carry the new columns; `PromptView` carries `count`, `optional`, `chooseCharacter`, `targets`, `notSeatIds`, and the script's characters when `chooseCharacter`.
  - `submitPrompt` accepts `{ promptId, targetSeatIds, characterId?: string }`. A submission is valid if either:
    - the prompt is `optional` and there are no targets and no character ("nobody"); or
    - all of these hold: exactly `count` distinct targets from the snapshot; each one alive or dead as `targets` says (alive at dusk here; Task 8 switches this to publicly alive); none in `notSeatIds`; self only if `allowSelf`; and `characterId` present and on the script exactly when `chooseCharacter` is set.

    Valid picks are written to `target_1/2/3_id` and `target_character_id`.
  - **Waiting prompts:**
    - `CharacterModule.demonWaitsForMe?: true` (Lunatic).
    - At dusk, when a living seat with that flag gets a real prompt, every real Demon's dusk prompt gets `waits_for_seat_id` set to it.
    - `openPrompt` and `hasOpenPrompt` skip waiting prompts with `released_at` null, so the phone shows its usual waiting screen.
    - The Lunatic's submission releases the Demon's prompt in the same transaction. It sets `released_at` and `header` = "The <character name> chose <names>" (or "… chose nobody"), and rings the Demon's channel.
    - `releasePrompt(db, gameId, seatId)` (`POST st/release`) releases it by hand with the header "The <character name> has not chosen".
    - A release that finds `released_at` already set does nothing.
  - Resolves:
    - Gambler: if healthy and the guess isn't the target's real character, an `ability` death of the Gambler.
    - Courtier: if healthy and the chosen character is held (as a real character) by a seat, `drunk` on that seat ending `dayOf(night + 2)` (three nights and three days). A permanent `used` on the Courtier either way.
    - Professor: if healthy and the target is dead with a real `townsfolk` character, a revival. `used` either way.
    - Exorcist: if healthy and the target's real team is `demon`, `exorcised` on the target ending this night, plus `infoFor` the Demon: `players` [Exorcist seat] with `characterId` = the Exorcist's id. A Demon step whose actor is `exorcised` resolves to outcome `exorcised` with nothing else (engine rule in `nightSt`, not in each Demon).

- [ ] **Step 1: Write the failing tests**
  - `prompts.test.ts`: base shapes for each action type; the decoy is unchanged.
  - `bmr/prompts.test.ts`:
    - Po after a "nobody" night asks for 3; Po on night 2 after night 1 asks for 1 (rules decision).
    - The Exorcist can't pick last night's target.
    - A used Courtier gets the decoy.
    - The Gambler's wrong guess kills a healthy Gambler; a right guess or a drunk Gambler doesn't.
    - The Courtier naming a character not in play: `used`, no drunk.
    - The Professor reviving a dead Outsider: nothing.
    - The Exorcist on the Lunatic: nothing.
  - `nightPhone.test.ts`:
    - "Nobody" is accepted only on optional prompts.
    - 3 targets on a count-3 prompt.
    - A dead target is refused on an `alive` prompt.
    - A character not on the script is refused.
  - `waitingPrompt.test.ts` (**Review Focus 4**):
    - The Demon's phone has no open prompt until the Lunatic submits; then its header names the Lunatic's picks.
    - Release by hand, then the Lunatic submits: still one release, the header stays as released, and the Demon submits once.
    - A dead Lunatic: the Demon's prompt doesn't wait.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `PlayerPhone`: a "Nobody" button on optional prompts; a character list (searchable select) when `chooseCharacter`; dead/alive filtering and greyed-out `notSeatIds`.
  - `NightPanel`: a "Release the Demon's prompt" button on a waiting Demon row.
- [ ] **Step 4: Run** `npm test` and `npm run e2e -- full-game.spec.ts`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: new prompt shapes and the Lunatic's waiting prompt`.

### Task 8: Demons (Zombuul, Pukka, Shabaloth, Po) and looking dead

**Files:**
- Modify: `bmr/{zombuul,pukka,shabaloth,po}.ts`, `abilities/{types,deaths}.ts`, `src/server/{steps,day,nightPhone,nightSt,games}.ts`, `src/app/api/rooms/[roomCode]/table/route.ts`, `src/app/table/[roomCode]/TableScreen.tsx`, `src/app/st/[gameId]/StGame.tsx` (grimoire label)
- Test: `bmr/demons.test.ts`, `src/server/zombuul.test.ts` (create)

**Interfaces:**
- Consumes: `WakeContext` gains `today: { deaths: { seatId: string; characterId: string; team: Team; cause: DeathCause }[]; dayAbilities: { seatId: string; characterId: string; targetSeatId: string | null; result: string }[] }` and `tonightDeaths: { seatId: string; cause: DeathCause }[]` (filled from the day before this night and this night so far). The checklist is rebuilt on every `nightView`, so `wakes` may read tonight's events.
- Produces:
  - Zombuul:
    - `wakes`: only if `today.deaths` is empty.
    - `resolve`: a `demon_kill`.
    - `preventsDeath`: on itself, healthy, not `used`, and the death not unstoppable → `'appears_dead'`.
    - The pipeline writes the `deaths` row (what everyone saw), permanent `appears_dead` and `used` effects, and leaves `seats.is_alive` true. The second death is real.
  - **Publicly alive** = `is_alive` and no `appears_dead` effect. Exported as `publiclyAliveSql(alias: string): string` from `src/server/effects.ts`. It is used for:
    - the phone's player lists and alive marks;
    - the table screen;
    - `dayView`'s alive count and vote threshold;
    - who may nominate;
    - ghost votes;
    - prompt `targets: 'alive'` checks.

    Engine, win check and night state use real `is_alive`. The ST grimoire shows "alive (looks dead)".
  - Pukka:
    - `resolve` (every night, including night 1): `poisoned` on the target, ending `nightAfter(phase, 1)`, with `needsLiveSource`.
    - From night 2, last night's Pukka-poisoned seat (from `state.effects`) gets a `demon_kill`, through `deathOutcome`; its poison is not renewed.
  - Shabaloth: `resolve` gives two `demon_kill` deaths. Choice `may_revive` with last night's Shabaloth targets that are dead now; no revival is pre-filled.
  - Po `resolve`: no targets → outcome `no_action`; otherwise a `demon_kill` per target.

- [ ] **Step 1: Write the failing tests**
  - `bmr/demons.test.ts`:
    - The Zombuul doesn't wake after a day death and wakes after a quiet day.
    - The Zombuul's first death is `appears_dead`, the second is real, and a poisoned Zombuul dies for real.
    - **Review Focus 3:** the Pukka's victim made `safe` by the Innkeeper survives the night and is no longer poisoned.
    - The Pukka on night 1 poisons only.
    - A dead Pukka's victim doesn't die (rules decision).
    - Shabaloth kills two and offers last night's dead picks.
    - Po with 3 targets kills 3.
  - `zombuul.test.ts` (server):
    - After the Zombuul's first death, other phones show them dead and the table screen shows them dead.
    - The vote threshold uses the public count, and the Zombuul can't nominate.
    - `winSuggestion` doesn't call evil's two-player win while the Zombuul plus two others are really alive.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: all PASS, golden master unchanged.
- [ ] **Step 5: Commit** `feat: the four Bad Moon Rising Demons and looking dead`.

### Task 9: Night steps of Minions and Outsiders (Godfather, Goon, Lunatic, Grandmother, Moonchild, Gossip, Tinker)

**Files:**
- Modify: `bmr/{godfather,goon,lunatic,grandmother,moonchild,gossip,tinker}.ts`, `abilities/{types,state}.ts`, `src/lib/rules/nightChecklist.ts`, `src/server/{nightSt,day}.ts`, `src/app/api/games/[gameId]/st/death/route.ts`, `src/app/st/[gameId]/{NightPanel,DayPanel}.tsx`
- Test: `bmr/nightSteps2.test.ts`, `src/server/death.test.ts` (extend or create)

**Interfaces:**
- Produces:
  - Godfather:
    - `outsiderShifts: [1, -1]` (used in Task 12).
    - `wakes` (other nights): only if `today.deaths` has a seat whose team is `outsider`.
    - `resolve`: an `ability` death through `deathOutcome`.
  - `CharacterModule.onTargeted?(holder: SeatState, actor: SeatState, state: NightState): { effects: ActiveEffect[]; roleChanges: { seatId: string; toCharacterId: string; toAlignment: Alignment }[] } | null`:
    - `buildNightState` calls it for the first action tonight, in night order, that targets the holder, before that action resolves.
    - Goon (healthy): `drunk` on the actor ending `dayOf(night)`, and a role change of the Goon to the actor's alignment (same character).
    - The engine records the role change with `roleChangeCause: 'ability'` and `source_character_id` goon.
  - Lunatic:
    - `showsAs: 'demon'`, `neverWorks: true`, `demonWaitsForMe: true` (Task 7), `toldToDemon: true` (Task 6).
    - `wakesAtOwnOrder: true` (new flag): `buildNightChecklist` places the seat at the Lunatic's own night order, but `actingCharacterFor` (prompt, wake rule) is the shown Demon.
    - The Lunatic's step resolves to `no_action` (its real character never works).
  - Steps the ST runs alone (no prompt; `confirmStep` creates the action row):
    - Grandmother (other nights): `wakes` if a seat with this Grandmother's `grandchild` effect is in `tonightDeaths` with cause `demon_kill`. `resolve`: an `ability` death of the Grandmother if healthy.
    - Moonchild: `wakes` if `today.dayAbilities` holds a `moonchild_pick` by this seat. `resolve`: an `ability` death of the picked seat if it is good and the Moonchild is healthy.
    - Gossip: `wakes` if `today.dayAbilities` holds `gossip_true` by this seat. `resolve`: choice `pick_victim` over living seats, no pre-filled death; outcome `recorded` if the Gossip is unhealthy.
  - `CharacterModule.diesAnytime?: true` (Tinker). `POST st/death` accepts `{ seatId, abilityOfSeatId?: string }`. With `abilityOfSeatId`, the death is cause `ability` with that seat's character as source, allowed only when that seat holds a `diesAnytime` character and is the dying seat. The night and day panels show "<Tinker name> dies" on that seat's row.

- [ ] **Step 1: Write the failing tests** in `bmr/nightSteps2.test.ts`:
  - The Godfather wakes only after an Outsider died today, and their kill goes through the pipeline (Sailor survives).
  - **Review Focus 3:** two players target the Goon; only the first is drunk, and the Goon's alignment changes once.
  - A poisoned Goon does nothing. A poisoned player choosing a healthy Goon still triggers it (check the Goon's wiki examples first; record any difference).
  - The Lunatic sits at order 7 on other nights, gets their shown Demon's prompt, and their step is `no_action`.
  - The Grandmother's step appears only when her grandchild died to the Demon tonight.
  - The Moonchild's pick of an evil player gives no death.
  - The Gossip step offers every living seat and pre-fills nobody.
  - `death.test.ts`: the Tinker's ability death saves `cause 'ability'` and `source_character_id` tinker; using it on a non-Tinker seat is refused.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: all PASS, golden master unchanged.
- [ ] **Step 5: Commit** `feat: Godfather, Goon, Lunatic, Grandmother, Moonchild, Gossip and Tinker at night`.

### Task 10: The day (executions, Gossip, Moonchild, Pacifist, Devil's Advocate, Minstrel, Mastermind)

**Files:**
- Create: `src/lib/characters/abilities/execution.ts`, `src/app/api/games/[gameId]/st/gossip/route.ts`, `src/app/api/games/[gameId]/st/moonchild/route.ts`
- Modify: `abilities/types.ts`, `bmr/{pacifist,minstrel,mastermind,devilsadvocate,gossip,moonchild}.ts`, `src/server/day.ts`, `src/app/api/games/[gameId]/st/execute/route.ts`, `src/app/st/[gameId]/DayPanel.tsx`
- Test: `src/lib/characters/abilities/execution.test.ts`, `src/server/dayBmr.test.ts` (create)

**Interfaces:**
- Produces:
  - `CharacterModule.onExecution?(executed: SeatState, holder: SeatState, healthy: boolean, dies: boolean, phase: string): { stChoice?: 'survives'; effects?: ActiveEffect[]; extraDay?: true } | null`:
    - Pacifist: `stChoice` when the executed seat is good, the Pacifist is alive and healthy.
    - Minstrel: when the executed seat is a Minion and `dies`, `drunk` on every other seat ending `dayOf(day + 1)`, from a living, healthy Minstrel.
    - Mastermind: `extraDay` when the executed seat is the Demon and `dies`, from a living, healthy Mastermind.
  - `executionResult(seats: SeatState[], executedSeatId: string, effects: ActiveEffect[], phase: string): { dies: boolean; blockedBy: string | null; needsChoice: 'survives' | null; effects: ActiveEffect[]; extraDay: boolean }`. It sends an `execution` death through `deathOutcome` (Sailor, Tea Lady, Fool, Devil's Advocate) and then asks every `onExecution`.
  - `execute(db, gameId, nominationId, opts: { scarletWomanTakesOver: boolean; survives?: boolean })`. When `needsChoice` and `survives` is missing → `INVALID_INPUT` "Choose whether the player dies".
    - The execution is always recorded as today's execution.
    - A survival writes no death and a `day_abilities` row (`result execution_survived`, `character_id` = the blocking or choosing character).
    - Effects, `used` and the Mastermind's `used` (marks the extra day) are written in the same transaction.
    - `undoExecution` removes all of them.
  - `dayView` gains `execution: { needsChoice: 'survives' | null }` for the nomination on the block, and `extraDay: { endsOnPhase: string } | null` (the banner).
  - `recordGossip(db, gameId, seatId, result: 'gossip_true' | 'gossip_false' | 'gossip_unsure')` → `POST st/gossip`; one per Gossip per day; undo by sending `null`.
  - `recordMoonchildPick(db, gameId, seatId, targetSeatId | null)` → `POST st/moonchild`. Shown on the day panel for a dead seat whose module has `picksWhenDead: true` and no pick yet since it died.

- [ ] **Step 1: Write the failing tests**
  - `execution.test.ts`:
    - A healthy Sailor executed survives.
    - A Devil's Advocate-protected player executed survives; a Devil's Advocate drunk by the Minstrel doesn't protect.
    - A good player executed with a Pacifist needs a choice; an evil one doesn't.
    - A Minion executed with a Minstrel makes all others drunk until the next day's dusk, dead players included.
    - The Demon executed with a healthy Mastermind gives `extraDay`; a poisoned Mastermind doesn't (rules decision).
    - A Zombuul who looks dead, executed, dies for real.
  - `dayBmr.test.ts`:
    - Executing with `survives: true` writes `execution_survived` and no death.
    - **Review Focus 5:** undo removes the Minstrel's drunk rows, the Fool's `used`, the survival row and the extra-day banner.
    - A Gossip `true` today makes the Gossip's step appear tonight.
    - A Moonchild pick is offered only after the Moonchild died.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** `DayPanel`:
  - a "Dies / Survives" choice before Execute when needed;
  - a "Gossip made a statement: true / false / not sure" control on a living Gossip;
  - a Moonchild pick select;
  - the extra-day banner.
- [ ] **Step 4: Run** `npm test` and `npm run e2e -- full-game.spec.ts end-game.spec.ts`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: executions with reactions, Gossip and Moonchild by day`.

### Task 11: Winning (Mastermind, Zombuul)

**Files:**
- Modify: `src/lib/rules/day.ts`, `src/server/endGame.ts`, `src/app/st/[gameId]/EndGamePanel.tsx`, `bmr/mastermind.ts`
- Test: `src/lib/rules/day.test.ts`, `src/server/endGame.test.ts`

**Interfaces:**
- Produces:
  - `suggestWin` input gains `extraDay: { phase: string; executedAlignment: Alignment | null } | null`:
    - While an extra day is pending (the Demon was executed with a Mastermind, through the night after, until the extra day's end), the Demon being dead suggests nothing.
    - On the extra day, an execution of a good player suggests evil `mastermind_good_executed`; of an evil player, good `mastermind_evil_executed`.
    - At dusk of the extra day with no execution, the suggestion is good `mastermind_no_execution` (rules decision). `openNight` from the extra day is refused with `INVALID_STATE` "The game ends today: end it on the end-game panel".
  - `OUTCOMES` gains the three Mastermind outcomes; `EndGamePanel` lists them only when the game's script has a character with `extendsGame: true` (set on the Mastermind).
  - The "only two players left" check counts real `is_alive` seats (rules decision on the Zombuul).

- [ ] **Step 1: Write the failing tests:**
  - The Demon executed with a Mastermind gives no suggestion on that day and the night after.
  - On the extra day:
    - Executing a good player gives evil `mastermind_good_executed`.
    - Executing an evil player gives good `mastermind_evil_executed`.
    - With no execution, dusk is refused and the suggestion is good `mastermind_no_execution`.
  - A TB game's suggestions are unchanged (existing tests).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** `extraDay` is read from the Mastermind's `used` effect written in Task 10.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: the Mastermind's extra day in the win check`.

### Task 12: Setup and the draw (Godfather ±1, Lunatic's shown Demon)

**Files:**
- Modify: `src/lib/rules/{setup,draw,validateSetup,pool}.ts`, `src/server/setup.ts`, `src/app/st/[gameId]/StGame.tsx`, `bmr/lunatic.ts`
- Test: `src/lib/rules/{setup,draw,validateSetup}.test.ts`, `src/server/setup.test.ts`

**Interfaces:**
- Produces:
  - `outsiderShiftsFor(['godfather'])` returns `[1, -1]`; validation accepts either count; the draw picks one with `seededPick`; `outsider_shift` saves the one used.
  - A module with `showsAs: T` needs a shown character of team `T` that is on the script:
    - The Drunk: a Townsfolk not in play (today's rule).
    - The Lunatic: any Demon on the script (it may match the real Demon).
    - `validateSetup` errors name the team ("Choose the Demon the Lunatic believes they are"), worded from the team, not the character.
    - The draw picks the shown character with `seededPick`.
  - The setup screen's shown-character select is labelled from the team ("Shown Townsfolk" / "Shown Demon").

- [ ] **Step 1: Write the failing tests:**
  - A 7-player BMR setup with a Godfather accepts exactly 1 Outsider (base 0; −1 would be negative, so `outsiderShiftsFor` drops a shift that makes any count negative).
  - A 9-player setup with a Godfather accepts 1 or 3 Outsiders.
  - A Lunatic without a shown Demon is invalid; with the Pukka shown, it's valid.
  - The draw of a Lunatic game gives a shown Demon.
  - TB tests unchanged.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` and `npm run e2e -- draw-pool.spec.ts drawing.spec.ts`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: Bad Moon Rising setup: Godfather shift and the Lunatic's shown Demon`.

### Task 13: No character names in the app

Release 1 left TB names in UI files (NightPanel's `'poisoner'`, `RavenPreset`, `StGame`, `DayPanel`, `InfoBox`, `RavenPanel.spySeatId` / `recluseSeatId`). In a BMR game they would show wrong hints.

**Files:**
- Modify: `src/test/noCharacterNames.test.ts`, every `src/app/**` file the guard flags, `src/server/nightSt.ts` (rename `spySeatId` → `registersGoodSeatId`, `recluseSeatId` → `registersEvilSeatId`)
- Test: `src/test/noCharacterNames.test.ts`

- [ ] **Step 1:** Extend the guard to `src/app` (skip `*.test.ts`, `*.spec.ts`). Add a fixture test: a temporary string containing a quoted character id is flagged. Run it. Expected: FAIL, listing the UI literals.
- [ ] **Step 2:** Replace each literal with a module flag or character data. Character *names* shown to people come from `getCharacter(id).name`, never a literal.
- [ ] **Step 3: Run** `npm test` and `npm run e2e`. Expected: all PASS.
- [ ] **Step 4: Commit** `refactor: the app names no character outside its data and modules`.

### Task 14: Data dictionary, export README and glossary

**Files:**
- Modify: `docs/data-dictionary.md`, `src/server/export.ts` (README text), `GLOSSARY.md`
- Test: `src/server/export.test.ts`

- [ ] **Step 1: Write the failing test:** the export README mentions `execution_survived`, `gossip_true`, `moonchild_pick`, `appears_dead`, `prefill_key` and `target_character_id`.
- [ ] **Step 2: Update the dictionary** for every new column and enum value from Task 2, and the meaning of `ends_phase`. Also cover:
  - what `death_cause 'ability'` means;
  - how to find the Mastermind's extra day;
  - how a Zombuul's first death looks in the data (a `deaths` row plus `appears_dead`, `is_alive` true).

  Update the README. Add glossary terms met in this release: "pipeline", "pre-fill key", "seeded pick".
- [ ] **Step 3: Run** `npm test`. Expected: PASS.
- [ ] **Step 4: Commit** `docs: data dictionary and export notes for Bad Moon Rising`.

### Task 15: Whole BMR games, a BMR golden master and a browser test

**Files:**
- Create: `src/server/bmrGames.test.ts`, `src/test/golden/bmrScenarios.ts` (+ snapshots), `e2e/bmr-game.spec.ts`
- Modify: `src/test/golden/golden.test.ts` (run the BMR scenarios too), `playwright.config.ts` (add the two ALLOW flags to `webServer.env`)

- [ ] **Step 1: Write `bmrGames.test.ts`:** complete games through the real server routes (nightTestKit / dayTestKit with `scriptId: 'bad-moon-rising'`), at 5, 7, 10 and 13 players. One game for each ending:
  - Good wins: each of the four Demons executed; `mastermind_evil_executed`; `mastermind_no_execution`.
  - Evil wins: two left after a Demon kill (Shabaloth double kill); two left after an execution; `mastermind_good_executed`.
  - Every game's saved rows pass `checkGameRows`:
    - one death per dead seat;
    - every death has `source_character_id` except executions and ST calls;
    - every step-written row has `step_action_id`;
    - no unreleased info at the end.
- [ ] **Step 2: Record** 3 BMR golden scenarios (Lunatic + Godfather, Pukka + Innkeeper + Fool, Zombuul + Mastermind) with the release-1 golden tools. Run the golden test twice. Expected: stable.
- [ ] **Step 3: Write `e2e/bmr-game.spec.ts`:** a 7-player BMR game in the browser covering:
  - Sailor and Innkeeper steps confirmed;
  - the Lunatic's waiting prompt released;
  - a Pukka kill;
  - a Gossip statement;
  - an execution survived by the Pacifist choice;
  - a good win.

  Check that TB e2e specs still pick TB with BMR now listed: each existing spec selects its script explicitly or still passes.
- [ ] **Step 4: Run** `npm test` and `npm run e2e`. Expected: all PASS.
- [ ] **Step 5: Commit** `test: whole Bad Moon Rising games, golden master and browser test`.

### Task 16: Full check and report

- [ ] **Step 1:** `npm test`: all PASS; `git diff --stat src/test/golden/__snapshots__` shows only the new BMR snapshots and no TB change.
- [ ] **Step 2:** `npm run test:pg` (real Postgres): all PASS.
- [ ] **Step 3:** `npm run lint` and `npm run build`: no errors.
- [ ] **Step 4:** `npm run e2e` (stop any server on port 3100 first): all PASS.
- [ ] **Step 5:** On the safe in-memory dev server with the ALLOW flags, play one 8-player BMR game in the browser with phones in other tabs, covering:
  - the Lunatic's wait;
  - Innkeeper safe + Pukka;
  - a Gambler death;
  - a Zombuul appearing dead;
  - the Mastermind's extra day.

  Screenshot the ST night panel with step boxes, a phone's character-choice prompt, and the stats page with the script filter. Then play one TB game and confirm it plays as before.
- [ ] **Step 6:** Report to the user:
  - what changed and the test results;
  - every file created, changed or deleted, plus any rules corrections the implementers found;
  - ask before pushing.

  Next steps are the user's call: merge, a playtest deploy with the ALLOW flags (a Vercel preview), the group playtest, then setting `playable: true` for BMR.

---

## After this plan

Sects & Violets gets its own short design and plan on this engine (spec §9 lists what it needs:
madness, the Vortox flipping info, character changes, the Philosopher, new win conditions).
