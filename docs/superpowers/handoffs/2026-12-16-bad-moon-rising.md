# Handoff: finishing Bad Moon Rising (from Task 10)

For whoever, or whichever coding agent, continues the build. Read this whole page first.

- **Plan:** [2026-12-14-bad-moon-rising.md](../plans/2026-12-14-bad-moon-rising.md), 16 tasks. Tasks 1–9 are done and reviewed (last code commit `2aa1034`, 1,233 tests passing). **Start at Task 10.** Task 10 was never begun.
- **Design:** [2026-12-12-bad-moon-rising-design.md](../specs/2026-12-12-bad-moon-rising-design.md). The decisions on this page correct the plan and the design where they differ.
- **Order:** Tasks 10, 11 and 12 one after another (they touch the same files and build on each other), then 13, 14, 15, a review of the whole branch with one round of fixes, and Task 16 last.
- **Sects & Violets** is being designed in parallel, as documents only. Please don't start on it.

## Getting started

You need Node 20 or newer.

```bash
git clone https://github.com/Dylan-Ennis/clocktower-companion.git
cd clocktower-companion
git switch bmr
git switch -c bmr-task-10
npm ci
npm test
```

All tests should pass before you change anything. A first message for a coding agent:

> Read `docs/superpowers/handoffs/2026-12-16-bad-moon-rising.md` and `AGENTS.md` first. Then do Task 10 of the plan it links to, tests first, and stop when Task 10 is done so I can review it.

Open one pull request into `bmr` per task.

## Ground rules

1. **Never push or merge to `main`.** `main` deploys to the live app. Make your own branch from `bmr` and open pull requests into `bmr`.
   `vercel.json` on `bmr` stops Vercel from building any branch except `main`, because preview builds would use the live database. Keep that setting in your branch.
2. **Never use the real database.** If you have an `.env.local`, `npm run dev` connects to whatever it names. You need no env file at all: without `DATABASE_URL` the app uses a throwaway in-memory database. Safe server, in bash:

   ```bash
   DATABASE_URL= NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY= SUPABASE_SERVICE_ROLE_KEY= \
   ALLOW_UNRELEASED_SCRIPTS=1 NEXT_PUBLIC_ALLOW_UNRELEASED_SCRIPTS=1 npx next dev -p 3100
   ```
3. **Bad Moon Rising stays `playable: false`.** Switching it on is the owner's call, after a playtest.
4. **Trouble Brewing must not change.** Its golden snapshots stay byte for byte the same.
5. **No official card text.** All wording in our own words.
6. **Don't delete files without asking the owner.** Touch only the files a task names; if another must change, keep it small and list it in the pull request.
7. **Migrations:** add only. Never edit, rename or drop anything in an existing one. `20261214000001` is unreleased, but treat it as fixed too and add a new file.
8. Read `AGENTS.md`: this Next.js version differs from what you may remember.
9. Tests first. One file: `npx vitest run --configLoader runner <path>`. Everything: `npm test` (4–5 minutes). Also `npx tsc --noEmit` and `npm run lint`. A lone 30-second timeout under load is not a real failure: rerun that file alone.
10. Read a character's page on the official wiki before writing its tests. The official rules beat the plan.

## Words used here

- **Storyteller (ST):** runs the game and confirms every result.
- **Pre-fill:** the app's suggested result for a step.
- **Step:** one character's turn in the night list.
- **Decoy:** the harmless question a phone gets when its player has nothing to do.
- **Impaired:** drunk or poisoned.

## Decisions already made

Don't reopen these without asking the owner.

**Choosing and prompts**
- Who can be chosen: living players only for the Sailor, Chambermaid and Devil's Advocate; dead only for the Professor; anyone for the rest. Only the Chambermaid and Professor can't choose themselves.
- A prompt that nobody could answer (too few valid targets, or no dead player for the Professor) becomes the decoy.
- Choosing spends a once-per-game ability. If the ST never confirmed it, dawn saves only the `used` row.
- The Sailor's pre-fill: the target is drunk if a Townsfolk, otherwise the Sailor.
- Setup draws use the existing injected random source. `seededPick` is only for night pre-fills. (This overrides the plan's Task 12.)

**Drunk, poisoned and dead**
- A lasting effect **ends** when its source dies, and is **paused** while its source is impaired. Modules declare this in `effectTraits` (`needsLiveSource`, `needsHealthySource`). A drunk or poison effect a player has on themself is exempt from the pause.
- An ended effect stays ended if its source comes back to life.
- A character not alive just before its step does nothing, unless it sets `actsWhenDead`.
- Trouble Brewing keeps one known oddity on purpose: the ST's own poison mark is lost when the Poisoner picks the same player and dies that night. Don't fix it, and don't copy it to new characters.

**Demons**
- An exorcised Demon's step runs with no picks, so a Pukka's earlier victim still dies.
- The Pukka's step is offered even while its prompt is unanswered.
- An exorcised or unanswered night is not "chose nobody" for the Po, and an earned three-kill charge survives it.
- For any Demon, a multi-kill stops if the killer dies or is impaired partway.
- The Zombuul's first death is faked: a `deaths` row and `appears_dead`, with `is_alive` left true. Never two faked deaths.
- A death with no step is placed by the night order of its `source_character_id`, or after the Demon if it has none. One rule, used everywhere.

**Lunatic, Goon, Chambermaid**
- The Lunatic's fake Demon info goes out at Start on the role card, exactly like the real Demon's.
- The real Demon always learns the Lunatic's current choice once: above their own question, or at dawn.
- Dawn is blocked by a waiting prompt only until the ST releases it.
- The Goon reacts to the first player who chooses it each night, even an impaired one. The ST picking a player is not a choice. The Lunatic choosing the Goon counts, and the Demon still reads the true choice.
- The Chambermaid counts living players with a real prompt or their own info. The Lunatic counts on night 1.

## What Tasks 10–12 need to know

**Judging a death by day (Task 10)**
- `stateNow(tx, gameId, phase, seats)` in `src/server/day.ts` builds the state. Judge with `deathOutcome({ seatId, cause: 'execution', sourceCharacterId: '', sourceSeatId: null }, state)`.
- If it lands, call `killSeat(..., state)`, passing that state as the last argument. Without it every death is real, so a Zombuul would die the first time.
- If it doesn't land, save `extraEffects` yourself (for example the Fool's `used`). `blockedBy` may be `'storyteller'`, which is not a character id.
- Undo goes through `revertDeath`. Undo must leave no orphan rows: effects, `used`, the survival row and the extra-day banner all go.

**What players may see**
- A faked Zombuul death must look the same as a real one on every phone and the table screen, with no win check and no hint.
- That a player survived an execution is public. Why is not.
- Anything sent to a phone or the table uses `publiclyAlive`, never `alive`. The win check uses the real `alive`.

**Rows the night already reads (`day_abilities`, `phase` like `D1`)**
- Gossip: `player_id` the Gossip, `character_id` `gossip`, `result` `gossip_true` or `gossip_false`.
- Moonchild: `player_id` the Moonchild, `character_id` `moonchild`, `target_id` the chosen player, `result` `moonchild_pick`. The last one that day counts.
- Write them even if the player is impaired; health is judged at night.

**Win check**
- Until Task 11 lands, suggest no automatic winner when the Demon is executed with a living Mastermind.
- On the extra day, no execution means **good** wins. An impaired Mastermind gives no extra day.

**Setup (Task 12)**
- `startGame(db, gameId, { fakeDemonInfo })` already accepts the Lunatic's fake info. Build the setup editor for it.
- The setup screen also needs a "Shown Demon" choice, with the Demon in play allowed. `SetupPanel` in `StGame.tsx` has only the Drunk's Townsfolk one.

**Useful pieces already built:** `diesAnytime` (the Tinker's button), `onTargeted` (the Goon), `actsUnanswered` (the Pukka), and `landDeaths` with `killsResolution` (several deaths with correct "survives" wording).

## Fix list for after Task 15

1. A question closed unanswered at dawn doesn't count as the Demon having been told the Lunatic's choice. Count it only when `submitted_at` is set; otherwise send the choice at dawn.
2. `PlayerPhone.tsx`, about lines 90–98: the `reveal_ready` branch must also refresh the header above the question. This has no test yet.
3. Optional: tell the Demon if the Lunatic's choice was taken back and never redone.
4. Small ones:
   - The Sailor's summary says "cannot be killed"; it should say "cannot die", in the JSON and the seed.
   - `effects.ts`: the revival filter may drop an effect that a just-revived source makes later in the same phase. Check it.
   - `dawnQuestion.ts`, about line 8: can say "due to die" about someone already marked dead by hand.
   - Two stacked comment blocks on `startGame` in `setup.ts`.

## Task 16 must also cover

- `npm run test:pg` on a real PostgreSQL, especially `waitingPrompt.test.ts` and `nightSteps.test.ts`.
- In a browser, because nobody has looked at these yet: the Tinker button, the "who dies" picker, the Goon's "now evil" label, and the phone updating the header above the Demon's question.
