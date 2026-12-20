# Any-Script Engine (Release 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite the rules engine so every character's behaviour lives in its own module and the
engine knows no character by name, with Trouble Brewing playing exactly as before, and add the
data the next scripts need.

**Architecture:** Character facts stay in `src/data/characters/*.json`; behaviour moves to one
module per character under `src/lib/characters/abilities/`, found through a registry. The existing
rules files (`info.ts`, `kill.ts`, `nightFacts.ts`, `day.ts`, `nightChecklist.ts`, `setup.ts`,
`validateSetup.ts`, `pool.ts`, `draw.ts`) keep their exported functions and signatures where they
can and become dispatchers over the modules, so their tests and every caller stay unchanged. A
"golden master" of complete TB games, recorded before any change, proves nothing moved.

**Tech Stack:** Next.js 16, TypeScript, Postgres (Supabase; PGlite in tests), Vitest 4, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-12-bad-moon-rising-design.md` (this plan is its release 1;
release 2, Bad Moon Rising itself, gets its own plan once this one has shipped and its interfaces
are real).

## Global Constraints

- Next.js 16 has breaking changes: read the guide in `node_modules/next/dist/docs/` before touching any Next code (`AGENTS.md`).
- No change to how Trouble Brewing plays: same prompts, pre-fills, info, deaths and saved rows.
- No official card text anywhere: ability summaries, prompts and hints are in our own words.
- Migrations must be safe while the old code still runs: add tables, columns and enum values only; never rename or drop. Never edit an existing migration file; `20261201000002_seed_trouble_brewing.sql` is history.
- A new enum value is never used in the same migration file that adds it.
- Phones never touch the database; new tables get RLS enabled, `revoke all ... from anon, authenticated`, and grants to `service_role` only, like every other table.
- Every player action stays a server route.
- `npm run dev` uses the real database. Check the app only on the safe in-memory dev server (`npx next dev -p 3100` with `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` set to empty strings).
- The user's file rules: never delete a file without asking them first; touch only files this plan names (say so before changing any other); list every file created, changed or deleted at the end.
- Commit only once the user has said commits are fine for this work; never push without their go-ahead (`main` deploys to the live app).

## Review Focus

1. **A game in progress during the deploy.** A night started on the old code (prompts sent, kill confirmed, no `step_action_id` on its rows) must still undo, re-confirm and reach dawn on the new code. Test in Task 7.
2. **Old games in stats and export.** Games saved before the migration have nulls in every new column and no `game_characters` pool flags; stats, the stats page and `player_games.csv` must show them as before. Test in Task 11.
3. **The Drunk shown a character with a choice, and poisoned too** (Drunk-as-Monk poisoned: no protection, no crash; Drunk-as-Fortune-Teller still needs a red herring). Covered by the golden master scenario G5 and a module test in Task 5.
4. **3- and 4-player practice games** (no Minions): the distribution with an Outsider shift of 0 still gives Townsfolk and one Demon, and the Baron can't be required. Test in Task 9.
5. **Undo of a manual "Mark dead" and the Imp's kill in the same night** must not leave two deaths or lose one. Test in Task 7.

---

## File structure

```
src/lib/characters/
  types.ts                 (modify: edition union, ScriptData.id string, ScriptData.playable)
  index.ts                 (modify: many script files; scriptsList(), playableScriptIds())
  abilities/
    types.ts               (create: CharacterModule and the state/result types)
    registry.ts            (create: moduleFor(id), every module imported here)
    registry.test.ts       (create: every character has a module; no stray modules)
    tb/<id>.ts             (create: 22 files, one per TB character)
    tb/<id>.test.ts        (create where a module has behaviour beyond the existing rules tests)
src/lib/rules/             (modify each into a dispatcher; tests unchanged)
src/server/night.ts, nightSt.ts, nightInfo.ts, day.ts, endGame.ts, setup.ts, stats.ts, export.ts
src/server/steps.ts        (create: generic confirm/undo of a step's resolution)
src/test/golden/           (create: golden master games, dump, snapshots)
src/test/noCharacterNames.test.ts (create: guard that rules/server name no character)
supabase/migrations/20261213000001_any_script.sql (create)
scripts/generate-seed.ts   (modify: takes a script id and an output path)
docs/data-dictionary.md, GLOSSARY.md (modify)
```

---

### Task 1: Golden master of Trouble Brewing games (before any other change)

**Files:**
- Create: `src/test/golden/scenarios.ts`, `src/test/golden/dumpGame.ts`, `src/test/golden/golden.test.ts`
- Create (generated by the first run): `src/test/golden/__snapshots__/G1.json` … `G7.json`

**Interfaces:**
- Consumes: `startedGame` (`src/server/nightTestKit.ts`), `openNight`, `dawn`, `submitPrompt`, `openPrompt`, `confirmKill`, `sendInfo`, `setPoisonOverride`, `addNomination`, `setVotes`, `execute`, `recordSlayerShot`, `recordVirgin`, `markDeath`, `endGame` — all existing server functions, called exactly as their own tests call them.
- Produces: `dumpGame(db: Db, gameId: string): Promise<Record<string, unknown[]>>` and `GOLDEN_COLUMNS: Record<string, string[]>`; later tasks only run the test.

- [ ] **Step 1: Write `GOLDEN_COLUMNS`** in `dumpGame.ts`: for each table `games, game_setup, seats, phases, night_prompts, night_actions, status_effects, info_given, role_changes, deaths, nominations, votes, day_abilities, suspicion_picks, events`, the column list as it is today (read it from `information_schema.columns` once and paste it in as a literal), minus ids, timestamps (`*_at`), secrets (`seat_token_hash, channel_key, st_code_hash, st_channel_key, table_channel_key`) and `room_code`. Columns added later are never in this list, so new columns can't break the snapshot.
- [ ] **Step 2: Implement `dumpGame`**: select those columns for the game; replace every player id with its seat number (`P<n>`, `ST` for the Storyteller) and every seat id with `S<n>`; for `events`, keep `phase, actor, type` and the payload with ids replaced the same way; sort each table's rows by a stable key (phase, then seat number, then type).
- [ ] **Step 3: Write seven scenarios** in `scenarios.ts`, each a function `(db) => Promise<string /*gameId*/>` that plays a whole game through server functions:
  - G1 (8p): Poisoner poisons the Empath N1; Monk protects; Imp kills; info sent and checked; Slayer misses; Demon executed → good wins `demon_executed`.
  - G2 (9p): Imp kills itself, Scarlet Woman (alive, 5+ alive) becomes the Imp; later the new Imp is executed.
  - G3 (7p): Virgin nominated by a Townsfolk (executed at once); Saint executed later → evil wins `saint_executed`.
  - G4 (7p): Imp targets the Mayor, ST redirects; final three with no execution → `mayor_win`.
  - G5 (8p): Drunk shown the Fortune Teller with a red herring; Drunk-as-Monk in a second run of the same scenario (`G5b`), poisoned by an ST override; Ravenkeeper killed and given a preset answer.
  - G6 (8p): Spy sees the grimoire; Recluse registered as the Demon for the Fortune Teller.
  - G7 (5p): evil wins `final_two_by_kill`.
- [ ] **Step 4: Write `golden.test.ts`**: one `it` per scenario: `await expect(JSON.stringify(await dumpGame(db, await G1(db)), null, 2)).toMatchFileSnapshot('./__snapshots__/G1.json')`.
- [ ] **Step 5: Run it to create the snapshots**: `npx vitest run --configLoader runner src/test/golden` → creates the files; run it a second time → PASS with no file changes (proves the dump is deterministic).
- [ ] **Step 6: Read the snapshots** and check by eye that each game did what its scenario says (who died, how, who won). A golden master of a wrong game guards nothing.
- [ ] **Step 7: Commit** `test: golden master of complete Trouble Brewing games`.

From here on, **never update these snapshots**. A snapshot difference means the rewrite changed TB.

---

### Task 2: Database changes for any script

**Files:**
- Create: `supabase/migrations/20261213000001_any_script.sql`
- Create: `src/server/anyScriptSchema.test.ts`
- Modify: `docs/data-dictionary.md`

**Interfaces:**
- Note: `step_action_id` (which confirmed night step wrote a row, so undo removes exactly that step's rows) is an addition to the spec's data list, needed by Task 7.
- Produces (columns later tasks write): `game_characters(game_id uuid, character_id text, in_pool boolean null, primary key (game_id, character_id))`; `revivals(id uuid pk, game_id, phase phase_label, player_id, source_character_id text references characters, step_action_id uuid references night_actions null)`; `game_setup.outsider_shift integer null`; `deaths.source_character_id`, `deaths.step_action_id`; `status_effects.source_character_id`, `status_effects.ends_phase phase_label null`, `status_effects.step_action_id`; `role_changes.source_character_id`, `role_changes.step_action_id`; `night_actions.blocked_by_character_id text null`.
- Enum values added: `death_cause: ability`; `effect: drunk` (exists) plus `safe, appears_dead, grandchild, used, exorcised`; `role_change_cause: ability`; `night_outcome: blocked, exorcised, no_action`; `info_type: characters, players`; `win_reason: mastermind_good_executed, mastermind_evil_executed, mastermind_no_execution`.

- [ ] **Step 1: Write the failing test** `anyScriptSchema.test.ts`, two cases.
  (a) On `createTestDb()`: each new column exists (`information_schema.columns`) and each new enum value exists (`select unnest(enum_range(null::death_cause))::text`).
  (b) The back-fill, on its own `new PGlite()`: `applyMigrations(pg, { upTo: '20261208000001' })`, insert a TB game with `demon_kill`, `slayer_shot`, `virgin_trigger` and `starpass_self_kill` deaths and a `game_setup` row with `baron_in_play = true`, then `applyMigrations(pg)` for the rest. Expect `source_character_id` `imp`, `slayer`, `virgin`, `imp`; `outsider_shift = 2`; one `game_characters` row per TB character for that game, all with `in_pool` null.
- [ ] **Step 2: Run it**: `npx vitest run --configLoader runner src/server/anyScriptSchema.test.ts` → FAIL (columns missing).
- [ ] **Step 3: Write the migration**: the columns, tables (with RLS, revoke, grant as in `20261202000001_night.sql`), enum values (`alter type … add value if not exists`), and the back-fills (`deaths.source_character_id` from `cause`; `game_characters` from every existing game × the TB script's characters; `game_setup.outsider_shift = case when baron_in_play then 2 else 0 end`). No back-fill uses a new enum value.
- [ ] **Step 4: Add `opts?: { upTo?: string }`** to `applyMigrations` in `src/server/db.ts`: apply only files whose name sorts `<=` `upTo`, and skip files already applied, so a second call applies the rest. (Add `src/server/db.ts` to this task's files.)
- [ ] **Step 5: Run the test** → PASS. Run `npm test` → all green, golden master unchanged.
- [ ] **Step 6: Update `docs/data-dictionary.md`**: every new column, table and enum value, one line each, plain words.
- [ ] **Step 7: Commit** `feat: database ready for more scripts (sources, pools, revivals)`.

---

### Task 3: Character data for many scripts

**Files:**
- Modify: `src/lib/characters/types.ts`, `src/lib/characters/index.ts`, `src/data/characters/trouble-brewing.json`, `scripts/generate-seed.ts`, `src/lib/characters/troubleBrewing.test.ts`

**Interfaces:**
- Produces: `type Edition = 'tb' | 'bmr' | 'snv'`; `Character.edition: Edition`; `ScriptData.id: string`; `ScriptData.playable: boolean`; `scriptsList(): ScriptData[]`; `playableScriptIds(allowUnreleased: boolean): string[]`; `editionOf(characterId: string): Edition`. Existing `getScript`, `getCharacter`, `charactersForScript` unchanged.

- [ ] **Step 1: Write failing tests** in `troubleBrewing.test.ts`: `getScript('trouble-brewing').playable === true`; `playableScriptIds(false)` equals `['trouble-brewing']`; `editionOf('imp') === 'tb'`; character ids are unique across all loaded files (build a list from every file and compare `new Set(ids).size`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the types and functions; add `"playable": true` to the TB JSON; `index.ts` keeps a `files` array that later scripts append to, and throws at load if two files share a character id.
- [ ] **Step 4: Change `generate-seed.ts`** to take `<scriptId> <outputPath>` arguments and refuse to write to an existing file (old migrations are history). Update the `seed:gen` script's usage note in its header comment.
- [ ] **Step 5: Run** `npm test` → PASS, golden master unchanged.
- [ ] **Step 6: Commit** `feat: character data can hold more than one script`.

---

### Task 4: The module interface, the registry and 22 TB modules (shell)

**Files:**
- Create: `src/lib/characters/abilities/types.ts`, `src/lib/characters/abilities/registry.ts`, `src/lib/characters/abilities/registry.test.ts`, `src/lib/characters/abilities/tb/<id>.ts` × 22

**Interfaces:**
- Produces (every later task uses these names exactly):

```ts
// abilities/types.ts
import type { Alignment, Team } from '@/lib/characters';
import type { InfoContext, InfoDraft } from '@/lib/rules/info';

export type EffectKind = 'poisoned' | 'drunk' | 'protected' | 'safe' | 'master' | 'red_herring'
  | 'appears_dead' | 'grandchild' | 'used' | 'exorcised';
export type DeathCause = 'demon_kill' | 'execution' | 'slayer_shot' | 'starpass_self_kill' | 'virgin_trigger' | 'ability' | 'other';

export interface SeatState {
  seatId: string; seatNumber: number;
  characterId: string;            // real character now
  shownCharacterId: string | null; // what the player believes they are (Drunk)
  alignment: Alignment;
  aliveAtDusk: boolean;
}
export interface ActiveEffect {
  seatId: string; effect: EffectKind;
  sourceSeatId: string | null; sourceCharacterId: string | null;
  /** The effect ends once its source is dead or no longer this character (the Poisoner's poison). */
  needsLiveSource: boolean;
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
}

export interface WakeContext { night: number; seat: SeatState; executedToday: boolean; becameDemonTodaySeatId: string | null }

export interface InfoHooks {
  suggest(ctx: InfoContext): InfoDraft | null;
  check(draft: InfoDraft, ctx: InfoContext): { truth: 'true' | 'false' | 'n_a'; involvesRegistration: boolean };
  valid(draft: InfoDraft, ctx: InfoContext): boolean;
  render(draft: InfoDraft, ctx: InfoContext): string;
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
  resolve?(action: ActionInput, state: NightState): Resolution;         // Imp
  preventsDeath?(death: PlannedDeath, holder: SeatState, state: NightState): 'prevented' | 'redirect_allowed' | null; // Soldier, Mayor
  info?: InfoHooks;
  onDemonDeath?(holder: SeatState, aliveBeforeDeath: number, healthy: boolean): { becomesCharacterId: string } | null; // Scarlet Woman
  onNominated?(holder: SeatState, nominator: SeatState, healthy: boolean, nominatedBefore: boolean): { nominatorExecuted: boolean; registrationPossible: boolean } | null; // Virgin
  dayShot?(shooter: SeatState, target: SeatState, healthy: boolean, used: boolean): { hit: boolean; registrationPossible: boolean }; // Slayer
  loseIfExecuted?: boolean;              // Saint
  finalThreeWin?: boolean;               // Mayor
}
```

- `registry.ts`: `moduleFor(characterId: string): CharacterModule` (throws on unknown id) and `allModules(): CharacterModule[]`.
- Release 2 adds optional hooks (`onExecution`, `onDeath`, `win`, prompt shapes) without changing these.

- [ ] **Step 1: Write `registry.test.ts`**: every id in every loaded script has a module whose `id` matches; every module's id is a known character; `moduleFor('nobody')` throws.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Create `types.ts`** as above and **22 shell modules**, each exporting `const <name>: CharacterModule = { id: '<id>' }` plus its plain flags (`baron.outsiderShifts = [2]`, `drunk.showsAs = 'townsfolk'` and `neverWorks = true`, `fortuneteller.needsRedHerring = true`, `spy.registersAs = { teams: ['townsfolk','outsider'], alignment: 'good' }`, `recluse.registersAs = { teams: ['minion','demon'], alignment: 'evil' }`, `saint.loseIfExecuted = true`, `mayor.finalThreeWin = true`). Hooks arrive in Tasks 5–8.
- [ ] **Step 4: Run** → PASS; `npm test` green; golden master unchanged.
- [ ] **Step 5: Commit** `feat: one module per character (Trouble Brewing shells)`.

---

### Task 5: Night facts and info through the modules

**Files:**
- Modify: `src/lib/rules/nightFacts.ts`, `src/lib/rules/info.ts`, `src/lib/characters/abilities/tb/{poisoner,monk,butler,washerwoman,librarian,investigator,chef,empath,fortuneteller,undertaker,ravenkeeper,spy,drunk}.ts`
- Create: `src/lib/characters/abilities/health.ts`, `src/lib/characters/abilities/health.test.ts`

**Interfaces:**
- Consumes: Task 4 types.
- Produces: `isHealthy(seat: SeatState, effects: ActiveEffect[]): boolean` (not `poisoned`, not `drunk`, module not `neverWorks`); `liveEffects(effects, seats, sourceGone: (e: ActiveEffect) => boolean): ActiveEffect[]` (drops `needsLiveSource` effects whose source is gone). `nightFacts`, `standingWhenActed`, `suggestInfo`, `checkInfo`, `validDraft`, `renderInfo`, `infoKindFor` keep their exported signatures, except `InfoKind` widens to `string` and `infoKindFor(id)` returns the id when `moduleFor(id).info` exists, else `null`.

- [ ] **Step 1: Write `health.test.ts`**: a poisoned seat is not healthy; a `drunk` effect makes a seat unhealthy; the Drunk is never healthy; a Poisoner's poison drops out of `liveEffects` once `sourceGone` says so, an ST poison (no source) never does; Drunk-as-Monk, poisoned by an ST override, protects nobody (call `nightFacts` with that seat and expect `protectedSeatId === null`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement `health.ts`.** Then move the per-character branches of `info.ts` (`PAIR_TEAM`, the `switch (kind)` cases in `suggestInfo`, `checkInfo`, `validDraft`, `renderInfo`) into each info character's `info` hooks; shared helpers (`livingNeighbours`, `evilPairs`, `registers`, `seatById`, `nameOf`) move to `src/lib/rules/infoHelpers.ts` and `registers` reads `moduleFor(id).registersAs`. `info.ts` keeps `minion_info`/`demon_info` rendering, the dispatch, and the Ravenkeeper preset functions.
- [ ] **Step 4: Rewrite `nightFacts`** to walk dusk actions in night order and call each acting module's `resolveAuto` (Poisoner → `poisoned` with `needsLiveSource: true`; Monk → `protected`; Butler → `master`), applying ST overrides exactly as today, and using `isHealthy` for `worked`. Same return shape.
- [ ] **Step 5: Run** `npx vitest run --configLoader runner src/lib src/test/golden` → `info.test.ts`, `nightFacts.test.ts`, `health.test.ts` and the golden master PASS with no test edits.
- [ ] **Step 6: Commit** `refactor: night facts and info come from the character modules`.

---

### Task 6: The Demon's kill through the modules

**Files:**
- Modify: `src/lib/rules/kill.ts`, `src/lib/characters/abilities/tb/{imp,monk,soldier,mayor,scarletwoman}.ts`
- Create: `src/lib/characters/abilities/tb/imp.test.ts`

**Interfaces:**
- Consumes: `isHealthy`, Task 4 types.
- Produces: `imp.resolve(action, state): Resolution`; `soldier.preventsDeath` (`'prevented'` for `demon_kill` while healthy); `monk`'s `protected` effect read by a shared `deathBlockedBy(death, state): string | null` in `kill.ts` returning the blocking character id; `mayor.preventsDeath` → `'redirect_allowed'`. `suggestKill`, `starpassCandidate`, `KILL_OUTCOMES` keep their signatures and return values (adapters over `imp.resolve`).

- [ ] **Step 1: Write `imp.test.ts`**: `imp.resolve` gives `outcome 'kill_succeeded'` with one `demon_kill` death `sourceCharacterId 'imp'`; self-target gives `starpass_self_kill`, a `roleChanges` entry for the Scarlet Woman when she is alive, healthy and 5+ were alive at dusk, else the first living Minion by seat, and `choices` includes `'new_demon'`; Monk-protected target → `blocked_by_monk` and no death; healthy Soldier → `blocked_by_soldier`; Mayor target → death planned and `choices` includes `'death_redirect'`; unhealthy Imp → `poisoned_no_effect`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the hooks and make `kill.ts` an adapter (`suggestKill` maps the Resolution back to `KillSuggestion`).
- [ ] **Step 4: Run** `src/lib/rules/kill.test.ts`, `imp.test.ts`, golden master → PASS, no edits to `kill.test.ts`.
- [ ] **Step 5: Commit** `refactor: the Imp's kill is the Imp module's job`.

---

### Task 7: Generic step confirm and undo on the server

**Files:**
- Create: `src/server/steps.ts`, `src/server/steps.test.ts`
- Modify: `src/server/nightSt.ts` (`confirmKill`, `undoKill`, `confirmedKill`, `reopenPrompt`), `src/server/night.ts` (`poisonerGone`, `actsAfterDemon`, `becameDemonToday`, `poisonedOnDay`, `dawn`)

**Interfaces:**
- Consumes: `Resolution`, `moduleFor`.
- Produces: `applyResolution(tx: Db, gameId: string, phase: string, stepActionId: string, r: Resolution): Promise<void>` (writes deaths, effects, role changes, revivals with `step_action_id` and `source_character_id`, updates seats); `undoStep(tx, gameId, phase, stepActionId): Promise<void>` (removes exactly those rows and restores seats; for rows with a null `step_action_id` made by the old code, falls back to today's rule: this phase's `demon_kill`/`starpass_self_kill` deaths and `starpass` role changes). `confirmKill(db, gameId, input: ConfirmedKill)` keeps its signature and validation and calls these. `night.ts`: `sourceGone(tx, gameId, effect)` replaces `poisonerGone`; `actsAfterDemon(characterId, demonCharacterId)` uses the Demon in play; `becameDemonToday` matches `cause in ('scarlet_woman')` with any `to_character_id` whose team is `demon`; `poisonedOnDay` uses `needsLiveSource` via `source_character_id` instead of the literal `'poisoner'`.

- [ ] **Step 1: Write `steps.test.ts`**: (a) confirm a kill, re-confirm with another outcome, undo: no stray deaths or role changes; new rows carry `step_action_id` and `source_character_id = 'imp'`; (b) **game in progress during the deploy**: insert a confirmed kill the old way (death and starpass rows with null `step_action_id`, as `confirmKill` wrote them before), then re-confirm through the new code → exactly one death, starpass undone correctly, dawn works; (c) **manual Mark dead plus the Imp's kill** on different players in one night, then undo the kill → the manual death stays, the kill's death goes.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `steps.ts`; switch `confirmKill`/`undoKill`/`reopenPrompt` to it; replace the `'imp'`/`'poisoner'` literals in `night.ts` and `nightSt.ts` with module lookups (`moduleFor(id).resolve` marks the "kill row"; the Demon is the seat whose team is `demon`).
- [ ] **Step 4: Run** `npm test` → all server tests (`night.test.ts`, `nightSt.test.ts`, `deferredNight.test.ts`, …) PASS unchanged, golden master unchanged, `steps.test.ts` PASS.
- [ ] **Step 5: Commit** `refactor: confirmed night results are generic steps with sources`.

---

### Task 8: Day rules and the end of the game through the modules

**Files:**
- Modify: `src/lib/rules/day.ts`, `src/server/day.ts`, `src/server/endGame.ts`, `src/lib/characters/abilities/tb/{slayer,virgin,scarletwoman,saint,mayor,recluse,spy}.ts`

**Interfaces:**
- Consumes: `slayer.dayShot`, `virgin.onNominated`, `scarletwoman.onDemonDeath`, `saint.loseIfExecuted`, `mayor.finalThreeWin`, `isHealthy`.
- Produces: `slayerShooter`, `slayerShot`, `virginTrigger`, `scarletWomanTakes`, `suggestWin` keep their signatures and results; internally they find the module with the hook instead of the character id. `slayerShooter` finds a seat whose real or shown character has `dayShot`.

- [ ] **Step 1: Run** `src/lib/rules/day.test.ts`, `src/server/day.test.ts`, `src/server/endGame.test.ts` before changing anything → PASS (the baseline).
- [ ] **Step 2: Implement** the hooks and switch `day.ts`, `server/day.ts`, `endGame.ts` to them; the Scarlet Woman's role change writes `source_character_id = 'scarletwoman'` and becomes whichever Demon died (not the literal `'imp'`).
- [ ] **Step 3: Run** those tests and the golden master → PASS unchanged.
- [ ] **Step 4: Commit** `refactor: day abilities and wins come from the character modules`.

---

### Task 9: Checklist, prompts, setup, pool and draw through the modules

**Files:**
- Modify: `src/lib/rules/nightChecklist.ts`, `src/lib/rules/prompts.ts`, `src/lib/rules/setup.ts`, `src/lib/rules/validateSetup.ts`, `src/lib/rules/pool.ts`, `src/lib/rules/draw.ts`, `src/server/setup.ts`, `src/app/api/games/[gameId]/st/setup/route.ts`, `src/app/st/[gameId]/DrawPool.tsx` (and whichever ST component sends the setup save), `src/lib/characters/abilities/tb/{undertaker,scarletwoman}.ts`
- Test: `src/lib/rules/setup.test.ts` (add cases only)

**Interfaces:**
- Produces: `distributionFor(playerCount, opts?: { outsiderShift?: number; baronInPlay?: boolean })` (`baronInPlay: true` means `outsiderShift: 2`; kept so callers and tests don't change); `outsiderShiftsFor(characterIds: string[]): number[]` (all sums of the in-play modules' `outsiderShifts`, default `[0]`); `actingCharacterFor(seat)` uses `moduleFor(seat.characterId).showsAs` instead of `=== 'drunk'`; `undertaker.wakes` = `executedToday`; `scarletwoman.wakes` = `seat.seatId === becameDemonTodaySeatId`. `saveSetup(db, gameId, input: SetupInput & { pool?: string[] | null })` also writes `game_setup.outsider_shift` and `game_characters` (the script's characters, `in_pool` true/false from `pool`, null when no pool was used).
- Pool and draw: replace the `'baron'` literals with "minions whose module has a non-zero `outsiderShifts`"; `poolShortfall`'s wording for the Baron stays identical for TB.

- [ ] **Step 1: Add failing tests** to `setup.test.ts`: `distributionFor(7, { outsiderShift: 2 })` equals `distributionFor(7, { baronInPlay: true })`; `distributionFor(3, { outsiderShift: 0 })` gives 2 Townsfolk, 0 Outsiders, 0 Minions, 1 Demon; `outsiderShiftsFor(['baron','imp'])` is `[2]`; `outsiderShiftsFor(['imp'])` is `[0]`. Add to `src/server/setup.test.ts`: `saveSetup` with a pool writes one `game_characters` row per TB character with the right `in_pool`, and `outsider_shift` 2 with the Baron.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**, then pass `pool` from the setup screen's ticked list (`src/app/st/[gameId]/DrawPool.tsx` → its save call) through `POST /api/games/[gameId]/st/setup`.
- [ ] **Step 4: Run** `npm test` → PASS; every existing test in these files unchanged; golden master unchanged.
- [ ] **Step 5: Commit** `refactor: setup, draw and night order come from the character modules`.

---

### Task 10: No character names outside the modules; playable scripts

**Files:**
- Create: `src/test/noCharacterNames.test.ts`
- Modify: `src/app/api/games/route.ts`, `src/app/st/StHome.tsx`, `src/server/games.ts` (`createGame`), `src/server/nightTestKit.ts`

**Interfaces:**
- Produces: `createGame` forces `is_practice = true` when the script isn't playable; `POST /api/games` accepts any id in `playableScriptIds(process.env.ALLOW_UNRELEASED_SCRIPTS === '1')`, else `BAD_REQUEST 'That script is not available yet'`; `StHome` lists `playableScriptIds(process.env.NEXT_PUBLIC_ALLOW_UNRELEASED_SCRIPTS === '1')` by name; `startedGame(db, characters, opts & { scriptId?: string })` (default `'trouble-brewing'`).

- [ ] **Step 1: Write `noCharacterNames.test.ts`**: read every non-test `.ts` file under `src/lib/rules` and `src/server` (skip `*TestKit.ts`) and fail, naming file and line, on any quoted character id from any loaded script. UI files are out of scope for release 1.
- [ ] **Step 2: Run** → FAIL, listing what Tasks 5–9 missed. Fix each by moving it into its module.
- [ ] **Step 3: Write failing tests** in `src/server/games.test.ts`: a game on a script with `playable: false` (a test-only script file registered in the test) is saved with `is_practice = true`. Route test: with the env var unset, an unplayable script id is refused.
- [ ] **Step 4: Implement**; run `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: scripts can exist before they are playable`.

---

### Task 11: Stats and export across scripts

**Files:**
- Modify: `src/server/stats.ts`, `src/lib/stats.ts`, `src/app/api/groups/[code]/stats/route.ts` (reads a `script` query parameter), `src/app/stats/[code]/StatsPage.tsx`, `src/server/export.ts`, `docs/data-dictionary.md`
- Test: `src/server/stats.test.ts`, `src/server/export.test.ts` (add cases)

**Interfaces:**
- Produces: `groupStats(db, groupId, opts: { includePractice: boolean; scriptId?: string | null })`; `StatsView.scriptId: string | null`; `player_games.csv` gains `starting_edition` (after `starting_alignment`); export `TABLES` gains `game_characters` and `revivals`.

- [ ] **Step 1: Write failing tests**: `groupStats` with `scriptId: 'trouble-brewing'` counts only TB games; **an old game** (rows inserted with every new column null and no `in_pool`) appears in totals, by player count and by character exactly as before; `player_games.csv` has `starting_edition = tb` for TB seats and an empty cell for seats with no starting character; the zip contains `game_characters.csv` and `revivals.csv`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**; add a script filter (All / each script that has ended games) to the stats page; update the export README text and `docs/data-dictionary.md`.
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: stats can be filtered by script; export carries pools and sources`.

---

### Task 12: Full check before release

**Files:**
- Modify: `GLOSSARY.md` (any new term met while building)

- [ ] **Step 1:** `npm test` → all PASS; the golden master snapshots are byte-for-byte unchanged (`git diff --stat src/test/golden/__snapshots__` shows nothing).
- [ ] **Step 2:** `npm run test:pg` (real Postgres) → all PASS.
- [ ] **Step 3:** `npm run lint` and `npm run build` → no errors.
- [ ] **Step 4:** `npm run e2e` (stop any server on port 3100 first) → all PASS, including `full-game.spec.ts`, `draw-pool.spec.ts`, `end-game.spec.ts`.
- [ ] **Step 5:** On the safe in-memory dev server, play one 7-player TB game in the browser with phones in other tabs: draw with a pool, Poisoner, Imp kill, info, a nomination, execution, end. Screenshot the ST night panel and stats page.
- [ ] **Step 6:** Report to the user: what changed, the test results, the list of every file created, changed or deleted; ask before pushing. After the push, confirm the live site serves the new version (no `gh` on this machine: load the live site), and suggest one real TB game on it before any BMR work is made playable.

---

## After this plan

Release 2 (Bad Moon Rising) gets its own plan, written against these real interfaces: the 25 BMR
modules and their tests, the new hooks (`onExecution`, `onDeath`, `win`, prompt shapes), phone
prompt changes (choose a character, 0–3 players, optional, waiting prompts), several deaths per
night, revivals, the "check again" marking, ST controls, whole simulated BMR games and the phone
playtest.
