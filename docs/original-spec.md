# Clocktower Companion: Project Spec

A mobile-first web app for running in-person Blood on the Clocktower games. Players submit night actions privately on their phones, the Storyteller sees everything on one screen and sends each player their info, and every game is logged to a database for stats and analysis.

The Storyteller (ST) always makes the judgment calls. The app carries information privately and records it. It does not decide what info players get.

## Goals

1. Remove the "everyone close your eyes" night phase. Players act on their phones; the ST resolves the night from a dashboard.
2. Log every game in a clean, consistent structure for later analysis (role win rates, regression, player ratings).
3. Work well on phones (portrait, one hand, big tap targets) and on a laptop or tablet for the ST.

## Tech stack (suggested, change if there is a good reason)

- Next.js (App Router) + TypeScript, Tailwind CSS
- Supabase: Postgres database, Realtime for live updates between phones and the ST screen, Row Level Security so players only see their own data
- Hosted on Vercel (free tier)
- Code in a GitHub repo with a clear README (this is a portfolio project)

## Users and access

- **Storyteller:** creates a game, sets it up, sees all submissions, sends info, logs day events, ends the game.
- **Player:** joins with a short room code, picks their name from the player list (or adds a new name), sees only their own role, info, and action forms.
- No passwords for v1. A game is joined by room code; the ST link has a separate secret ST code.

## Scripts and characters

- **v1 is Trouble Brewing only.** Build and test only the 22 Trouble Brewing characters. Don't build forms or rules for other scripts yet.
- Still build it so other scripts can be added later without rewriting the app: characters, night order, and action types live in data (a `characters` table or JSON), not hard-coded into pages, and the games table has a script_id.
- The create-game screen can show a script dropdown with only "Trouble Brewing" for now.

## Night order (official Trouble Brewing sheet)

Players submit their choices on their phones at the same time, but the ST resolves them **in this order**, because each step can change the next one. The ST dashboard should list the night as a checklist in exactly this order and skip characters who aren't in play (or are dead, unless their ability says otherwise). Night order positions must be stored in the characters data so other scripts work the same way.

**First night**

1. Dusk (everyone's screen goes to night mode)
2. Minion info: Minions learn who the Demon is (and each other). Only in games with 7+ players.
3. Demon info: the Demon learns its Minions and 3 bluffs (characters not in play). Only in games with 7+ players.
4. Poisoner: chooses a player to poison
5. Washerwoman
6. Librarian
7. Investigator
8. Chef
9. Empath
10. Fortune Teller
11. Butler: chooses their Master
12. Spy: sees the grimoire
13. Dawn

**Other nights**

1. Dusk
2. Poisoner: chooses a player to poison
3. Monk: chooses a player to protect from the Demon (not themself)
4. Scarlet Woman: only if she became the Demon today; she learns she is now the Imp
5. Imp: chooses a player to kill. If the Imp chooses themself, they die and a Minion becomes the new Imp (the ST wakes and tells them)
6. Ravenkeeper: only if they died tonight; chooses a player and learns their character
7. Empath
8. Fortune Teller
9. Undertaker: only if someone was executed today; learns that player's character
10. Butler: chooses their Master
11. Spy: sees the grimoire
12. Dawn: ST announces who died

**Why this order matters (the ST should see these as short hints on the dashboard):**

- The Poisoner goes first, so whoever they poison gets no working ability tonight (wrong or no info, Monk protection fails, Imp kill fails if the Imp is poisoned).
- The Monk acts before the Imp, so protection is in place before the kill.
- The Imp's kill is resolved before the Empath, Fortune Teller, and Undertaker, so their info reflects who is alive at dawn. The Ravenkeeper only wakes if the kill landed on them.
- A kill can fail: the target was protected by the Monk, is the Soldier, or the Imp was poisoned. If the Imp targets the Mayor, the ST may choose a different player to die instead.
- Poison lasts through the next day (so a poisoned Slayer's shot or Virgin's ability can fail too) and ends at the next dusk.
- The Drunk believes they are a Townsfolk and gets that Townsfolk's form, but their ability never works. The ST can give them any info.

## Night action types (drives which form a player sees)

| Action type | TB roles | Player form |
|---|---|---|
| choose_one_player | Poisoner (every night), Butler (every night, not themself), Monk (not first night, not themself), Imp (not first night, may choose themself) | pick 1 player |
| choose_two_players | Fortune Teller (every night) | pick 2 players (any, alive or dead, can include themself) |
| info_only | Washerwoman, Librarian, Investigator, Chef (first night only); Empath (every night); Undertaker (other nights, only after an execution) | "Waiting" screen, then the info the ST sends |
| on_death | Ravenkeeper | form appears only after the ST marks them killed at night |
| see_grimoire | Spy (every night) | ST sends a grimoire summary as info |
| receive_only | Minion info, Demon info + bluffs, Scarlet Woman becoming the Imp, a Minion becoming the Imp after a starpass | info pushed by the ST |
| day_ability | Slayer (once per game, during the day), Virgin (triggers on first nomination) | nothing at night; logged by the ST in the day log |
| none | Soldier, Mayor, Saint, Recluse, Baron, Scarlet Woman (normally) | decoy prompt (see below) |

**Decoy prompt so every phone looks the same:** players with nothing to do still get a prompt, "Pick the player you suspect most," and submit. Everyone is tapping something, so nobody can tell roles apart. Bonus: those picks get logged as a nightly suspicion vote, which is great data (are good players getting better at finding evil as the game goes on?).

## Storyteller screens

1. **Create game:** script, Storyteller name, player count, seating order (drag to arrange).
2. **Setup:** assign each player's role (random draw button plus manual override), alignment, Drunk's shown role, Fortune Teller red herring, Demon bluffs (3 characters), Baron/other setup changes. Players then see their role privately.
3. **Night dashboard:** the night order checklist (see Night order). Each row shows the player, role, what they chose (live as submissions come in), and a box to send that player their info. Toggles for poisoned and drunk status each night. Option to mark info as true or false (or "storyteller choice").
4. **Day log:** nominations (nominator, nominee), vote count, executed yes/no, Slayer shots, Virgin triggers, any other public ability use.
5. **Deaths:** mark deaths with night/day number and cause (demon kill, execution, ability, other).
6. **End game:** winning team and win reason (demon executed, final two alive, Saint executed, Mayor win, other) plus optional notes.

## Privacy rule: players can't prove their role with their phone

Only the Storyteller sees the true effects of roles. A player should never be able to clear themselves by showing their phone to someone else.

- **Submitted actions disappear.** After a player submits a night action, their screen only says "Submitted" (the same for every player). Their choices are never shown back to them, and the app never sends a player's own submission history back from the server.
- **No action history on the phone.** Nothing from past nights is stored on the phone (no local storage, no cached pages). Refreshing the page does not bring old choices back.
- **Role is view once.** At the start of the game, the player taps to reveal their role. It shows for about 10 seconds (or until they tap "Got it"), then it's gone for the rest of the game, like looking at your token in person. If a player forgets, the ST can re-send their role from the dashboard (the ST decides, just like a player asking the ST in person).
- **Info from the Storyteller (ST setting per game, default "view once"):**
  - *View once:* the player taps to reveal their info, it shows for about 10 seconds, then hides for good. They have to remember it, like they would in person.
  - *Hold to view:* same press-and-hold behavior as the role.
- **Same screen for everyone.** "Submitted," "Waiting," and "Nothing to do tonight" screens look identical, so nobody can tell roles apart by glancing at a phone.
- **Server-side enforcement.** Hiding must happen on the server (Supabase Row Level Security and API design), not just by hiding things with CSS. Players' requests should only ever return what they're allowed to see right now.
- **Known limit:** a website can't block screenshots or someone photographing a phone. This setup makes cheating clearly deliberate rather than casual, which is good enough for a friend group.

## Player screens

- Join (room code, pick name)
- My role (view once at game start, see privacy rule above)
- Night: the action form for their role, then a generic "Submitted" screen, then the info the ST sends (view once or hold to view)
- Day: a neutral screen (role is not viewable again unless the ST re-sends it)
- Dead state: marked as dead (ghost vote used yes/no); same privacy rules apply

## Database tables

Design rules:

- Every table links by IDs (game_id, player_id, character_id). No free text for anything that has a fixed list.
- Every row that happens during play has a **phase** (`N1`, `D1`, `N2`, `D2`, ...) so events can be put in order.
- Keep raw facts, not conclusions. For example, log who the Imp targeted and what happened, instead of only logging who died. Stats can always be calculated later; facts that weren't recorded are gone for good.
- Add an append-only **events** log of everything that happens, with timestamps. If a table ever has a bug, the game can be rebuilt from the log.

**Reference tables (rarely change)**

| Table | Columns | Why |
|---|---|---|
| characters | id, name, team (townsfolk, outsider, minion, demon, traveller), default_alignment, edition, first_night_order, other_night_order, action_type, ability_text | Drives forms and night order for any script |
| scripts | id, name, is_official, source_json | Trouble Brewing, other scripts, and custom ones |
| script_characters | script_id, character_id | Which characters are on each script |
| players | id, display_name, created_at | One row per real person, reused across games |

**One row per game**

| Table | Columns | Why |
|---|---|---|
| games | id, room_code, st_code, script_id, storyteller_player_id, player_count, traveller_count, townsfolk_count, outsider_count, minion_count, demon_count, info_view_mode, started_at, ended_at, status, winning_team, win_reason (demon_executed, demon_killed_by_slayer, final_two, saint_executed, mayor_win, other), final_day, final_alive_count, is_practice, notes | Outcome plus everything needed to compare games fairly (size, script, Storyteller) |
| game_setup | game_id, demon_bluff_1, demon_bluff_2, demon_bluff_3, red_herring_player_id, drunk_shown_character_id, baron_in_play, setup_notes | Setup choices that shape the whole game |

**One row per player per game**

| Table | Columns | Why |
|---|---|---|
| seats | id, game_id, player_id, seat_number, starting_character_id, starting_alignment, final_character_id, final_alignment, is_traveller, died_in_phase, death_cause, survived, ghost_vote_used, experience_note (e.g. first game) | Core table for role win rates, seat position, and player stats |

**Events during play**

| Table | Columns | Why |
|---|---|---|
| phases | game_id, phase (N1, D1, ...), started_at, ended_at, alive_count_at_start | How long nights take (did the app speed things up?) and how many were alive each phase |
| night_actions | id, game_id, phase, player_id, character_id_used, target_1_id, target_2_id, submitted_at, was_poisoned, was_drunk, ability_worked (yes/no), outcome (e.g. kill_succeeded, blocked_by_monk, blocked_by_soldier, mayor_redirect, poisoned_no_effect) | Lets you measure things like how often the Monk actually saves someone |
| status_effects | id, game_id, phase, player_id, effect (poisoned, protected, drunk, master, red_herring), source_player_id | Who was affected by what and when |
| info_given | id, game_id, phase, player_id, info_type (two_players_one_character, number, character, grimoire, minion_info, demon_info, role_reminder), shown_player_1_id, shown_player_2_id, shown_character_id, shown_number, info_text, info_is_true (true / false / n.a.), registered_as_note (how a Spy or Recluse was shown), sent_at, viewed_at | Structured info instead of free text, so you can ask "how often was info true, and did teams with true info win more?" |
| role_changes | id, game_id, phase, player_id, from_character_id, to_character_id, from_alignment, to_alignment, cause (starpass, scarlet_woman, other) | The Imp passing to a Minion, Scarlet Woman becoming the Demon |
| deaths | id, game_id, phase, player_id, cause (demon_kill, execution, slayer_shot, starpass_self_kill, virgin_trigger, other), caused_by_player_id | Clean source for "who died when and how" |
| suspicion_picks | id, game_id, phase, player_id, suspected_player_id | From the decoy prompt; tracks how well each player reads the table |

**Day phase**

| Table | Columns | Why |
|---|---|---|
| nominations | id, game_id, phase, nominator_id, nominee_id, vote_count, alive_count, threshold_needed, on_the_block (yes/no), executed (yes/no) | The core of the day |
| votes | id, nomination_id, voter_id, voted_yes, was_ghost_vote | Voting patterns: do evil players vote together? Who gets fooled? (Optional for v1 if logging each vote is too slow; vote_count alone is fine to start) |
| day_abilities | id, game_id, phase, player_id, character_id, target_id, result (e.g. slayer_hit, slayer_miss, virgin_triggered) | Slayer shots and Virgin triggers |
| public_claims (optional, later) | id, game_id, phase, player_id, claimed_character_id | Lets you measure bluff success: how often an evil player's claim was believed. Only if the ST can log it quickly |

**Calculated later (not stored by the app):** player skill ratings, role win rates, regression results. These come from analysis of the exported CSVs, so the app stays simple.

## Stats page (v1, simple)

- Games played, good vs evil win rate overall and by script and player count
- Win rate by role (with game counts shown next to every number)
- Per player: games played, wins as good, wins as evil
- Export all tables as CSV (for analysis in Python or Excel)

## Keep the Storyteller in charge

The app should feel like a better grimoire, not a replacement for the ST.

- The ST chooses which characters go in the game. The app only does the random "draw from the bag" (with manual override).
- The ST decides all info, poisonings, drunk effects, and how the Spy and Recluse register.
- Deaths, executions, and the morning announcements are still done out loud by the ST. The app just records them.
- The whole day phase (talking, nominations, voting) still happens in person. The ST logs the results in a few taps.
- The ST dashboard must be fast: resolving a night should take a few taps per player so the ST spends time on the table, not the screen.

## Storyteller workload: no more work than running the night by hand

Rule: the ST should never type something the app can figure out on its own.

**Filled in automatically (zero ST effort):** night_actions (from phones), suspicion_picks, phases and timestamps, the events log, seats, status_effects from the Poisoner/Monk/Butler choices, deaths caused by the Imp's kill once the ST confirms it.

**Calculated by the app, ST only overrides when needed:**
- **Kill outcome:** the app pre-fills the result from what it already knows (target protected by the Monk, target is the Soldier, Imp poisoned, otherwise "dies"). The ST taps Confirm, or changes it (e.g. Mayor redirect).
- **Info is true or false:** the app checks the info against the grimoire where it can (Washerwoman, Librarian, Investigator, Chef, Empath, Fortune Teller, Undertaker, Ravenkeeper) and marks it. The ST only steps in for Spy and Recluse registration calls.
- **Info entry is tap-based, not typed:** the ST taps players and a character token on the grimoire view, the same motion as pointing and showing a token in person. The app suggests correct info by default, and the ST can change it before sending.

**What the ST still does by hand (about the same as in person):** choosing info for each player, calling poison/drunk effects, Spy and Recluse registration, and confirming deaths.

**Logging level (ST setting per game):**
- **Light (default):** day phase logs only nominations, the vote count, and executions. A few taps per nomination.
- **Full:** also logs each individual vote. Best done by a helper (a dead player or anyone not playing) on a second phone, so the ST isn't slowed down.

**Target:** resolving a night takes about as long as running it by hand, or less. After the first test games, time how long each night takes (the phases table already records this) and trim anything that slows the ST down.

## Non-goals for v1

- No info is ever sent without the ST. The app may pre-fill a suggestion, but the ST always reviews and sends it.
- No AI storyteller.
- No accounts or passwords.

## Scaling to other scripts later (not for v1)

When another script (Sects & Violets, Bad Moon Rising, or a custom script) is added, **do not reuse the Trouble Brewing rules blindly.** Before building anything for the new script, go through this checklist:

1. **Recheck the night order.** Get the official night order for the new script's characters and update first_night_order and other_night_order in the characters data. Don't assume the Trouble Brewing order applies; new characters slot in at different points.
2. **Recheck every rule in the "Why this order matters" hints.** Poison, protection, and kill rules can work differently with new characters. Update or add hints for the ST.
3. **Check for new action types.** Other scripts have abilities that don't fit the current forms, such as choosing a character instead of a player, choosing yes/no, choosing alive or dead players only, or acting only once per game. Add new action types as needed rather than forcing them into existing ones.
4. **Check for characters that change the rules of the game,** such as characters that change other players' characters or alignment, multiple or different kinds of Demons, setup changes (adding or removing Outsiders), or "madness" (being required to act as a certain character). Make sure role_changes, status_effects, and game_setup can record them, and add new effect or cause values where needed.
5. **Check jinxes.** Some character pairs have special official rules when both are in play. Store jinxes as data and show them to the ST during setup.
6. **Travellers and Fabled.** Decide whether to support them, and how they appear in seats and stats (travellers are already flagged with is_traveller).
7. **Auto-calculated features.** The automatic true/false info check and the pre-filled kill outcome are written per character. New characters need their own checks, or should default to "ST decides" until a check is written.
8. **Data and stats.** Confirm the database tables can hold everything the new characters do (for example, abilities with three targets). Keep stats separated by script so results from different scripts aren't mixed.
9. **Custom and mixed scripts.** Import from the official Script Tool JSON. A custom script can only include characters whose forms, night order, and checks have already been built; anything else should be blocked or clearly marked "ST handles manually."
10. **Test before playing.** Run a full test game of the new script with fake players before using it with the group.

## Build order

1. Characters data for Trouble Brewing + database schema
2. Create game, join with room code, role assignment, private role reveal
3. Night actions from phones and the live ST dashboard (Supabase Realtime)
4. Sending info to individual players
5. Day log, deaths, end game
6. Stats page and CSV export
7. (Later, not v1) Other scripts and custom script import, following the scaling checklist above

## Done means

- A full Trouble Brewing game for 5 to 15 players can be run start to finish with phones only.
- Each player can only ever see their own role and info, and never their own past submissions.
- A player cannot pull up proof of their role, actions, or info to show someone else (except by screenshotting in the moment).
- Every game ends up as complete, clean rows in the tables above.
- Works well on an iPhone and an Android phone in portrait mode.
