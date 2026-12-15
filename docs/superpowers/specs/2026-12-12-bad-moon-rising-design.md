# Any-script engine and Bad Moon Rising — design

Approved by the user on 2026-12-12 (approach and outline); this document is the write-up.
A project, in two releases.

## Why

The user's friend group is tired of Trouble Brewing (TB) and wants more characters. The user
wants the two other official base scripts, Bad Moon Rising (BMR) and then Sects & Violets (S&V),
with the same depth the app gives TB today: a phone prompt, a suggested answer and a true/false
check for every character, and the app working out what each ability does. Later, the
Storyteller (ST) should be able to build a custom script from any characters.

The app is also a games-analytics portfolio project: its data must support win rate by role,
setup and player count, across scripts (see `docs/data-dictionary.md`).

This document covers the first project: **rewrite the rules engine so it works for any script,
then add Bad Moon Rising**. S&V and custom scripts get their own short designs later, built on
this one.

## Goals

- Every rule the app applies today keeps working exactly as it does now for TB.
- The engine knows no character by name outside that character's own file.
- All 25 BMR characters are fully automated, to the TB standard: phone prompt, pre-filled
  result the ST confirms, suggested info, truth check, and correct effects on later steps.
- Every death, effect, revival and character or alignment change records which character
  caused it.
- Every game saves its character list (the script) and the ST's draw pool.
- Stats and the export keep supporting win rate by role, setup and player count, across scripts.

## Non-goals (this project)

- Sects & Violets (next project; the engine must be ready for it, see "Ready for S&V").
- Custom scripts (the project after S&V; the data is ready for it here).
- Travellers and Fabled (a later project of their own).
- Jinxes (no BMR character has a jinx with another BMR character).
- Replay and QR join (not wanted yet).

## Anti-goals

- **No official card text.** Every ability summary, prompt and hint is in our own words. The
  official wording belongs to The Pandemonium Institute.
- **No half-finished script on show.** BMR appears in the app only when all 25 characters are
  done and tested ("all at once", the user's choice).
- **No change to how TB plays.** A TB game after the rewrite must give the same prompts, pre-fills,
  info, deaths and saved rows as before.
- **No loss of old data.** Games saved before the rewrite stay readable in stats and the export.

## Constraints

- Next.js 16 with breaking changes: read `node_modules/next/dist/docs/` before writing Next code
  (see `AGENTS.md`).
- Postgres on Supabase; phones never touch the database; every table has RLS with no policies.
- The app deploys to Vercel from `main`. Migrations must be safe while the old code is still
  running (add columns and enum values; never rename or drop in the same release).
- Every player action stays a server route (so AI players can join later).
- The ST confirms every result; the app suggests, it never decides alone.
- Check each character against the official rules (the Blood on the Clocktower wiki) before
  writing its tests. Where this document and the official rules disagree, the rules win and
  this document gets corrected.

## Approaches considered

1. **One code file per character, with hooks (chosen).** Each character is a module that
   answers set questions; the engine walks the night order and asks each one. Most rewriting
   up front; afterwards a new character is one file plus tests, and S&V and custom scripts are
   mostly "add more files".
2. **Abilities described as data** (JSON rules such as "choose 1 player, learn a number").
   Neat for simple characters; the odd ones (Mastermind, Zombuul, later Vortox and Pit-Hag)
   need code anyway, leaving two systems.
3. **Keep today's structure and add `if (zombuul)` branches.** Fastest for a few characters;
   with 50 characters across 20+ files it becomes unsafe to change.

The user chose 1.

## Decisions the user made

- Full automation for every new character, the hard ones included.
- BMR is released all at once, when all 25 characters are done. Rewriting how the game works
  is fine as long as everything works at the end.
- Order: engine rewrite + BMR, then S&V, then custom scripts. Travellers and Fabled later.
- Test thoroughly before release: rules tests per character, whole simulated games, TB
  regression tests, then a phone playtest with the group.

## Design

### 1. Releases

**Release 1: the engine rewrite, TB only.** Nothing new on screen. The 22 TB characters move into
modules; the data changes below go in. It goes live alone so that any mistake in the rewrite
shows up in a script the group already knows. At least one real TB game is played on it
before BMR goes live.

**Release 2: Bad Moon Rising.** All 25 characters, the new phone prompts and ST panels, and the
script in the "new game" picker.

Work for release 2 is merged to `main` as it is built, hidden behind a per-script `playable`
flag in the script data (`false` for BMR until release). The live new-game screen and
`POST /api/games` refuse a script that isn't playable, unless the server has the environment
variable `ALLOW_UNRELEASED_SCRIPTS=1` (set only in tests, the safe in-memory dev server and the
playtest preview deploy, never in production). A game on an unreleased script is always saved as
a practice game (`is_practice = true`, as 3- and 4-player games are), so test and playtest games
stay out of the stats by default. Note: `npm run dev` uses the real database; local BMR testing
uses the in-memory dev server instead. *(My calls: keeps branches short; the user's "all at
once" is about what players see; practice marking protects the analytics data.)*

### 2. Character modules

Character facts stay in JSON (`src/data/characters/<script>.json`): id, name, team, default
alignment, edition (`tb` | `bmr` | `snv`), night orders, prompt shape, ability summary, hints.
Behaviour moves to one module per character, e.g. `src/lib/characters/abilities/zombuul.ts`, and a
registry maps id → module. Every character gets a module, even one with almost no behaviour,
so the registry is complete and the engine never needs a "not found" case.

A module may implement any of these hooks. All are pure functions over a game state object;
the server loads the state, calls hooks, and saves what the ST confirms.

| Hook | Question it answers | TB examples | BMR examples |
|---|---|---|---|
| `setup` | Does it change the counts or need extra setup? | Baron +2 Outsiders; Drunk needs a shown Townsfolk; Fortune Teller needs a red herring | Godfather ±1 Outsider; Lunatic needs a shown Demon |
| `wakes` | Does it wake tonight? | Undertaker only after an execution | Godfather only if an Outsider died today; Zombuul only if nobody died today |
| `prompt` | What does the phone ask? | Fortune Teller: two players | Gambler: a player and a character; Po: nobody, one, or three |
| `resolve` | What does its choice do, in night order? | Poisoner poisons; Monk protects; Imp kills | Innkeeper: two safe, one drunk; Shabaloth: two die |
| `info` | What info is true, and is a sent answer true? | Empath's number | Chambermaid's number; Grandmother's player and character |
| `onDeath` | Does dying set something off? | Ravenkeeper wakes | Moonchild picks a player; Grandmother dies with her grandchild |
| `onExecution` | Does an execution do something extra? | Saint loses the game | Minstrel makes everyone drunk; Pacifist / Devil's Advocate may stop the death |
| `onNomination` | Does a nomination do something? | Virgin | — (S&V: Witch) |
| `preventsDeath` | Can it stop a death, and which kinds? | Monk, Soldier | Sailor, Tea Lady, Fool, Innkeeper, Devil's Advocate |
| `registersAs` | Can it pass as something else when checked? | Spy, Recluse | — |
| `win` | Does it change who wins or when? | Saint, Mayor | Mastermind; Zombuul's first death |

The engine's night pipeline:

1. At dusk the server builds the checklist from the script's night order and each module's
   `wakes`, and sends each phone its `prompt` (real or decoy, as today).
2. As the ST walks the checklist, each step calls `resolve` on the night state *as it stands
   after every earlier step*, so a poisoned or drunk character's ability fails, protection is in
   place before the kill, and so on. The result is a pre-fill the ST confirms or changes, like
   today's kill confirm.
3. Deaths go through every in-play `preventsDeath` before they land, then through `onDeath`.
4. At dawn, info is rechecked against the final state, as today.

**When the ST changes an earlier step.** Pre-fills are always recomputed from the confirmed steps
before them. If the ST changes a step after later steps were confirmed, each later confirmed step
whose pre-fill now comes out differently is marked "out of date: check again" and keeps its old
result until the ST confirms it again; dawn is blocked while any step is out of date. Nothing is
silently reset. Undo for every new control works the same way. *(My call: like today's info
recheck at dawn, and it never throws away a decision the ST made.)*

"Healthy" generalises today's "not poisoned and not the Drunk": a seat's ability works unless it
is poisoned or drunk (from any source) or is a character that never works (the Drunk; the
Lunatic's Demon ability).

`actingCharacterFor` generalises the Drunk: any seat with a **shown character** acts as that
character (Drunk → shown Townsfolk; Lunatic → shown Demon). The column stays
`seats.drunk_shown_character_id` / `game_setup.drunk_shown_character_id` (no rename while old code
runs) and is documented as "the character this player believes they are". *(My call.)*

Today's TB-specific code (`kill.ts`, `nightFacts.ts`, `info.ts`, `day.ts`, the `if imp / poisoner`
lines in `src/server/*`) moves into the TB modules. The engine files keep only the shared
mechanics.

### 3. Bad Moon Rising characters

Summaries in our own words. "Each night\*" means every night except the first. Exact night
order numbers come from the official night order for BMR (they are facts, not card text).

**Townsfolk**

| Character | What it does (our words) | What the app does |
|---|---|---|
| Grandmother | Learns one good player and their character at the start. If the Demon kills that player, the Grandmother dies too. | N1 info (player + character), suggested from a random good seat; marks the grandchild; `onDeath` of the grandchild by a Demon kill pre-fills the Grandmother's death. |
| Sailor | Each night picks a living player; one of the two is drunk until dusk. Can't die while healthy. | Prompt one player; ST picks which is drunk (pre-fill: the target, unless the Sailor picked themself); `preventsDeath` for the Sailor while healthy. |
| Chambermaid | Each night picks two other living players and learns how many of them woke tonight because of their own ability. | Prompt two players; info = number, counted from tonight's real (non-decoy) wakes before the Chambermaid's step; truth check. *Corrected 2026-12-14: only players who woke to use their own ability count (a real prompt, or their own info). Minion and Demon info wakes, and wakes caused by another player's ability (an exorcised Demon), do not count.* *Corrected 2026-12-15 (ruling B1): the phone offers living players only, and the Chambermaid cannot pick themself. Ruling B6: if fewer eligible targets exist than the prompt needs, the seat gets the decoy prompt, because a prompt nobody can answer would block dawn.* |
| Exorcist | Each night\* picks a player, not the same as last night. If it's the Demon, the Demon learns who the Exorcist is and doesn't act tonight. | Prompt one player (not last night's pick); if the target is the Demon and the Exorcist is healthy, the Demon's step is marked "exorcised: no action" and the Demon gets info naming the Exorcist. *Corrected 2026-12-15 (ruling B2): an exorcised Demon's step is its module's resolve with tonight's picks removed and outcome `exorcised`, so the Pukka's delayed kill of last night's victim still lands; the picks themselves do nothing.* |
| Innkeeper | Each night\* picks two players: neither can die tonight, but one of them is drunk until dusk. | Prompt two players; both marked safe tonight; ST picks which is drunk (pre-fill: random). *Corrected 2026-12-14: the Innkeeper may choose themself.* |
| Gambler | Each night\* picks a player and guesses their character; a wrong guess kills the Gambler. | Prompt player + character; pre-fill death if wrong and healthy. |
| Gossip | May say something out loud in the day. If it was true, someone dies that night. | Day panel: "Gossip made a statement: true / false / not sure" (ST decides). Night step if true and healthy: ST picks who dies. |
| Courtier | Once per game, at night, names a character; that character is drunk for three nights and three days. | Prompt character (optional, once); the seat holding it (if in play) is drunk from now until the end of the third day. |
| Professor | Once per game, at night\*, picks a dead player; if they are a Townsfolk, they come back to life. | Prompt one dead player (optional, once); revival if Townsfolk and healthy. |
| Minstrel | When a Minion is executed and dies, everyone else is drunk until the next dusk. | `onExecution`: if a Minion died and the Minstrel is healthy, all other seats drunk until dusk. *Corrected 2026-12-14: everyone else, dead players included, is drunk until dusk of the next day, not the next dusk.* |
| Tea Lady | If both of their living neighbours are good, those neighbours can't die. | `preventsDeath` for the two living neighbours when both are good and the Tea Lady is healthy. |
| Pacifist | An executed good player might survive. | `onExecution` of a good player with a healthy Pacifist: ST chooses "dies / survives" (no pre-fill: it's the ST's call). |
| Fool | The first time they would die, they don't. | `preventsDeath` once, if healthy; records that it was used. |

**Outsiders**

| Character | What it does (our words) | What the app does |
|---|---|---|
| Goon | Each night, the first player who targets the Goon with their ability is drunk until dusk, and the Goon switches to that player's alignment. | During resolution, the first ability targeting the Goon makes its user drunk (so that ability fails) and records an alignment change. *Corrected 2026-12-15 (ruling B4): a drunk or poisoned chooser still triggers a healthy Goon; only the first chooser each night counts; the Assassin kills the Goon and the Goon still turns; a Storyteller pick (the Grandmother's) is not a choice.* |
| Lunatic | Believes they are the Demon, but isn't. The real Demon knows who the Lunatic is and whom they pick at night. | Setup: a shown Demon. Gets the Demon prompt and fake Demon info (ST picks fake Minions and bluffs, pre-filled from real non-Minion seats). Their picks do nothing. On N1 the real Demon learns who the Lunatic is. On nights the Lunatic picks, the real Demon's prompt waits until the Lunatic has submitted, then appears with the Lunatic's picks above it (see "Phone prompts"). *Corrected 2026-12-14: a dead Lunatic does not wake, like every dead player, so the Demon's prompt does not wait for them (the wiki is silent; this is our ruling).* |
| Tinker | Might die at any time. | ST button "Tinker dies" on day and night panels. |
| Moonchild | When they learn they died, they publicly pick a living player; if that player is good, they die that night. | `onDeath`: ST records the pick (day panel or dawn); that night, a step pre-fills the death if the pick is good and the Moonchild was healthy. |

**Minions**

| Character | What it does (our words) | What the app does |
|---|---|---|
| Godfather | Starts knowing which Outsiders are in play. On a night after an Outsider died in the day, picks a player who dies. Adds or removes one Outsider at setup. | Setup ±1 Outsider (ST picks; the draw picks at random). N1 info: list of Outsider characters in play. `wakes` only if an Outsider died today; kill step like the Demon's. |
| Devil's Advocate | Each night picks a living player, not the same as last night; if that player is executed tomorrow, they don't die. | Prompt one player; `onExecution` stops the death if healthy. |
| Assassin | Once per game, at night\*, picks a player who dies, even if something would normally save them. | Prompt one player (optional, once); death ignores `preventsDeath`. |
| Mastermind | If the Demon is executed and dies, the game goes on for one more day; whoever is executed that day loses for their team. | `win`: on Demon execution with a healthy living Mastermind, no win; next day, execution of a good player → evil wins; of an evil player → good wins; no execution → evil wins. *Corrected 2026-12-14: with no execution on the extra day, good wins, not evil. Also our ruling (the wiki is silent): a poisoned or drunk Mastermind gives no extra day when the Demon is executed.* |

**Demons**

| Character | What it does (our words) | What the app does |
|---|---|---|
| Zombuul | Each night\*, if nobody died today, picks a player who dies. The first time the Zombuul dies, they stay alive but look dead to everyone. | `wakes` only if no death today. First death: a `deaths` row is saved (that is what everyone saw) plus an `appears_dead` effect, and `seats.is_alive` stays true. Everything public (phones, TV, vote threshold, ghost vote, nominations) treats the seat as dead; the engine and the win check treat it as alive. The second death is real. *(My call on storage; builder checks the public behaviour against the official rules.)* *Corrected 2026-12-14: while appearing dead the Zombuul counts as dead publicly (cannot nominate, votes once with a ghost vote, vote threshold) but as alive for the "two players left" evil win.* |
| Pukka | Each night picks a player who is poisoned. The player poisoned by the previous pick then dies and is no longer poisoned. | Prompt one player every night including N1; tonight's pick poisoned; last night's pick dies (subject to `preventsDeath`) and is cleared. *Corrected 2026-12-14: our ruling (the wiki is silent): the poison needs a live Pukka, and a dead Pukka's victim does not die.* |
| Shabaloth | Each night\* picks two players who die. A dead player picked last night may come back. | Prompt two players; two kill steps; ST may revive one of last night's dead picks. |
| Po | Each night\* may pick a player who dies. After a night of picking nobody, picks three players the next night. | Prompt "nobody or one player", or three players after a skip; kills accordingly. *Corrected 2026-12-14: the first night (the Po does not wake) does not count as "chose no-one". Corrected 2026-12-15 (ruling B3): an exorcised night is not "chose nobody" either, and an earned charge carries over exorcised nights, so the Po's last-night lookup skips exorcised nights.* |

### 4. Phone prompts

`night_prompts` today holds 1 or 2 players. It gains:

- `choose_count` allowed 0–3, plus `optional` (the player may submit "nobody").
- `choose_character` (boolean): the phone also shows a character list (the script's characters).
- `targets_must_be` (`any` | `alive` | `dead`), and `not_seat_ids` (e.g. Exorcist's last pick).
  *Corrected 2026-12-15 (ruling B1, official rules): the character data (JSON only, not stored in the database, like `playable`) sets `promptTargets`: `alive` only for the Sailor, Chambermaid and Devil's Advocate, `dead` for the Professor, and the default `any` for everyone else, including the Innkeeper, Exorcist, the four Demons, Gambler, Godfather and Assassin. `canTargetSelf` is false only for the Chambermaid and Professor. A JSON-only `promptOptional` marks the Courtier, Professor, Assassin and Po (the player may submit "nobody").*

**Waiting prompts (the user's choice).** Every prompt is still sent at dusk, with one exception: a
module may say its prompt *waits for* another seat's submission. In BMR only the real Demon does
this, and only when a Lunatic is in play and picks that night. Until the Lunatic submits, the
Demon's phone shows the decoy-style waiting screen ("Waiting…" looks the same as any phone that has
nothing to do yet); then the real prompt appears with a header such as "The Lunatic picked Sam".
`night_prompts` gains `waits_for_seat_id` and `released_at`. If the Lunatic is drunk or
poisoned it still picks (they believe they are the Demon), so the wait still applies *(corrected 2026-12-14: a dead Lunatic does not wake, so the Demon's prompt does not wait for them)*; if the
Lunatic never submits, the ST can release the Demon's prompt by hand. Everyone else answers at
dusk as today; TB is unchanged. (Alternatives rejected by the user: every phone waits for its
turn in night order — faithful but slows every night and reworks TB; the Demon learns at dawn —
cheap but the Demon could never match the Lunatic's kill.)

`night_actions` gains `target_3_id` and `target_character_id`. Decoy prompts are unchanged: every
phone has something to tap. Real prompts already differ from the decoy in their title today, so
the Gambler's character list or the Po's choices reveal no more than the Imp's prompt does now.
*(My call.)*

### 5. ST screens

The night checklist renders whatever pre-fill each module returns. New ST controls:
- choose which player is drunk (Sailor, Innkeeper);
- confirm a revival (Professor, Shabaloth);
- several deaths in one night, each with its cause;
- "Gossip statement" and "Tinker dies" on the day panel;
- Moonchild's pick;
- Pacifist's "dies / survives" on execution;
- Mastermind's extra day shown as a banner.

Every new control has an undo, as today's deaths do.

### 6. Data changes

Added in release 1 (empty for TB until used), all backwards-compatible:

- `characters.edition` accepts `bmr`, `snv`. `scripts.source_json` gains `playable`.
- New table `game_characters (game_id, character_id, in_pool boolean)`: the script's characters
  for this game, and which ones the ST ticked for the draw. Filled at setup for every new game.
  Old games: back-filled from the TB script with `in_pool` null (unknown).
- `game_setup.outsider_shift integer` (Baron +2, Godfather ±1). `baron_in_play` kept for old
  games and still written.
- `deaths.source_character_id`: the character whose ability killed them (Imp, Assassin, Gossip…);
  `death_cause` gains `ability` (a non-Demon ability: Gossip, Assassin, Godfather, Gambler,
  Moonchild, Grandmother, Tinker). Old rows back-filled (`demon_kill` → imp, `slayer_shot` →
  slayer, `virgin_trigger` → virgin, `starpass_self_kill` → imp).
- `status_effects.source_character_id` and `status_effects.ends_phase` (the phase the effect ends
  at, e.g. Courtier's drunk lasts to the end of a later day). `effect` gains `safe` (can't die
  tonight), `appears_dead` (Zombuul), `grandchild`, `used` (once-per-game abilities and the
  Fool), `exorcised`.
- New table `revivals (id, game_id, phase, player_id, source_character_id)`.
- `role_changes.source_character_id`; `role_change_cause` gains `ability` (the Goon's alignment
  change now; S&V's character changes later).
- `night_outcome` gains `blocked` (with `night_actions.blocked_by_character_id`), `exorcised`,
  `no_action` (Zombuul after a death, Po choosing nobody).
- `info_type` gains `characters` (a list, e.g. Godfather's Outsiders) and `players` (a list, e.g.
  the Lunatic's picks shown to the Demon).
- `win_reason` gains `mastermind_good_executed`, `mastermind_evil_executed`,
  `mastermind_no_execution`.

The export picks up new tables and columns by itself (it reads the catalogue); add
`game_characters` and `revivals` to its table list. `docs/data-dictionary.md` and the export
README are updated for every new column and value.

### 7. Stats

Already work across scripts: win rate by starting character, player count and script, because
every character id is unique across the three official scripts. Changes:
- The stats page gets a script filter (all / one script).
- `player_games.csv` gains `starting_edition` so analysis can split by where a character comes
  from once custom scripts mix them.

With `game_characters` and `outsider_shift`, "win rate by setup" (e.g. Godfather +1 vs −1, Lunatic
in play) can be measured.

### 8. Testing

1. **Rules tests per character** (Vitest, pure): every hook of every module, including the tricky
   cases from the official rules. Examples: Goon picked by a poisoned player; Tea Lady with one
   evil neighbour; Fool vs Assassin; Zombuul "killed" then executed; Pukka's victim protected the
   next night; Po after a skip; Exorcist on the Lunatic; Mastermind with no execution on the extra
   day; Courtier naming a character not in play; Godfather after an Outsider execution.
2. **Whole simulated games** per script, through the real server routes on the test database
   (as `nightTestKit` / `dayTestKit` do now): both teams winning every way the script allows,
   at several player counts.
3. **TB regression tests.** The server-route tests (`src/server/*.test.ts`) and the browser tests
   (`e2e/`) stay green with no change to their expectations. The pure unit tests of files the
   rewrite takes apart (`kill.test.ts`, `nightFacts.test.ts`, `info.test.ts`, `day.test.ts`) are
   rewritten as tests of the TB modules, keeping every case one-to-one, so nothing is dropped.
   *(My call: avoids keeping the old functions as wrappers; the route tests and the golden
   master carry the proof.)* Before the rewrite, record a set of complete TB games (the inputs and every saved row: a
   "golden master"); after the rewrite, the same inputs must produce the same rows (ignoring ids
   and times, and the new columns).
4. **Phone playtest** of BMR with the group on a test deploy before BMR is made playable.

### 9. Ready for S&V (checked, not built)

The hooks must already cover: madness (Cerenovus, Mutant) as an effect with a source; the Vortox
flipping truth checks (`info` gets the game state, so a demon module can say "all good info must
be false"); character changes mid-game (Pit-Hag, Barber, Snake Charmer, via `role_changes`);
setup shifts of +1 / −1 (Fang Gu, Vigormortis, via `outsider_shift`); the Philosopher gaining
another character's hooks; the Marionette as a second "shown character" case; new win conditions
(Klutz, Evil Twin, Vortox) through `win`. The S&V design checks these against the engine before
it starts.

## Left to the builder

- File layout inside `src/lib/characters/` and exact hook signatures.
- How the night state object is shaped and loaded.
- Wording of prompts, hints and ST buttons (our own words; plain English).
- Exact BMR night order numbers (from the official night order).
- Layout of the new ST controls within the existing panels.
- Splitting the work into plan tasks.
