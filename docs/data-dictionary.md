# Data dictionary

What every file in the export means. The export is the zip from "Download all data (CSV)" on the
group's stats page: one CSV per database table, for one group, finished games only.

Written from the database schema (`supabase/migrations/`) and the export code
(`src/server/export.ts`) on 2026-12-08. If a column is added, add it here.

## Reading the files

- **IDs** are long random codes. A column ending `_id` points at a row in another file:
  `player_id` → `players`, `game_id` → `games`, `nomination_id` → `nominations`, a `character_id`
  → `characters`.
- **Phase** is `N1`, `D1`, `N2`, `D2`…: night or day, and its number. A game starts in `N1`.
- **Alignment** is `good` or `evil`. **Team** is `townsfolk`, `outsider`, `minion` or `demon`.
- **Empty cell** means "not recorded" or "does not apply", never zero.
- **Practice games** are included. Filter them out with `games.is_practice` before any win-rate
  work. Games of 3 or 4 players are always practice.

## Start here: `player_games.csv`

One row per player per finished game, already joined. Enough for most win-rate questions.

| Column | Meaning |
|---|---|
| `game_number` | 1, 2, 3… in the order the group's games ended |
| `game_id` | The game, to join to other files |
| `ended_at` | When the game ended |
| `script` | The script played (Trouble Brewing) |
| `player_count` | Seats in the game |
| `is_practice` | True for practice games: leave these out of stats |
| `winning_team` | `good` or `evil` |
| `win_reason` | How it ended (see `games.win_reason`) |
| `final_day` | The day number the game ended on |
| `player` | The player's name |
| `player_alias` | "Player 3": the same person in every game, for sharing without names |
| `seat_number` | Their seat, clockwise from 1 |
| `starting_character`, `starting_team`, `starting_alignment` | What they were dealt |
| `starting_edition` | The edition of the character they were dealt (`tb`, `bmr` or `snv`); empty if nothing was dealt. Use it to compare scripts |
| `final_character`, `final_alignment` | What they ended as (differs after a starpass or the Scarlet Woman) |
| `won` | True if their final alignment is the winning team |
| `survived` | True if alive at the end |
| `died_in_phase`, `death_cause` | When and how they died, if they did |

## One file per table

### `games.csv`: one row per game

| Column | Meaning |
|---|---|
| `id`, `group_id`, `script_id` | The game, its group, its script |
| `room_code` | The four-letter code players typed (reused by "New game") |
| `storyteller_player_id` | Who ran it |
| `player_count` | Seats (3 to 15) |
| `townsfolk_count`, `outsider_count`, `minion_count`, `demon_count` | How many of each kind were dealt |
| `traveller_count` | Always 0 today (Travellers are not supported) |
| `status` | `ended` for every exported game |
| `started_at`, `ended_at`, `created_at` | Times |
| `current_phase` | The phase the game was in when it ended |
| `winning_team` | `good` or `evil` |
| `win_reason` | `demon_executed`, `demon_killed_by_slayer`, `mayor_win`, `saint_executed`, `final_two_by_kill`, `final_two_by_execution`, `final_two`, `other`; for more scripts also `mastermind_good_executed` (the Mastermind's extra day ended with good executing someone), `mastermind_evil_executed` (evil executed someone on it) and `mastermind_no_execution` (nobody was executed on it) |
| `final_day`, `final_alive_count` | Day number and players alive at the end |
| `is_practice` | Practice game: leave out of stats |
| `logging_level` | `light` or `full`. **Only `full` games have a row per voter in `votes.csv`** |
| `play_mode` | `in_person` (talking and voting out loud) or `online` (votes and chat on the phones; always `full`) |
| `notes` | The Storyteller's note on the ending |
| `day_timer_ends_at` | Last day timer's end time, if one was running |
| `info_view_mode` | Always `view_once` |

### `game_setup.csv`: one row per game

| Column | Meaning |
|---|---|
| `demon_bluff_1`, `_2`, `_3` | The three characters the Demon was told are not in play (games of 7+) |
| `red_herring_player_id` | The Fortune Teller's red herring |
| `drunk_shown_character_id` | The Townsfolk the Drunk thinks they are |
| `baron_in_play` | True if the Baron was dealt |
| `outsider_shift` | How many Outsiders the setup actually moved (in Trouble Brewing 2 with the Baron, otherwise 0). 0 whenever no character in play can shift the Outsiders, even in a 3–4 player game; empty only when unknown (a game with a shifting character whose counts match none of its shifts, and older 3–4 player games) |

### `seats.csv`: one row per player per game

| Column | Meaning |
|---|---|
| `id`, `game_id`, `player_id`, `seat_number` | The seat |
| `starting_character_id`, `starting_alignment` | Dealt role |
| `current_character_id`, `current_alignment` | Role when the game ended |
| `final_character_id`, `final_alignment` | Role at the end, set when the game is ended |
| `drunk_shown_character_id` | For the Drunk: the role they were shown |
| `is_alive`, `survived` | Alive at the end |
| `died_in_phase`, `death_cause` | When and how they died |
| `ghost_vote_used` | True if they spent their one vote while dead |
| `experience_note` | **Never filled in today** |
| `is_traveller` | Always false today |
| `released_at` | Set if the Storyteller freed the seat for another phone |

### `phases.csv`: one row per night or day

`phase`, `started_at`, `ended_at`, `alive_count_at_start`. Use it for how long days and nights took.

### `night_prompts.csv`: what each phone was asked each night

Every seat gets one prompt at dusk, so nobody can tell who really woke.

| Column | Meaning |
|---|---|
| `seat_id`, `phase`, `kind` | Whose prompt, when; `dusk` or `triggered` (Ravenkeeper) |
| `character_id`, `acting_character_id` | Their real role, and the role they act as (differs for the Drunk) |
| `alive_at_dusk` | Alive when night fell |
| `record_as` | `night_action` (a real ability) or `suspicion` (a guess at who is evil) |
| `st_poisoned` | The Storyteller's own poisoned call for this seat tonight, if they made one |
| `sent_at`, `submitted_at`, `closed_at` | Times: `submitted_at − sent_at` is how long they took |
| `title`, `header`, `choose_count`, `allow_self`, `preset` | The wording and rules of the prompt |

### `night_actions.csv`: abilities used at night

| Column | Meaning |
|---|---|
| `player_id`, `phase`, `character_id_used` | Who acted, when, as what |
| `target_1_id`, `target_2_id` | Who they chose |
| `was_poisoned`, `was_drunk` | Whether the app counted them as poisoned or drunk that night (see caveat 3) |
| `ability_worked` | Whether the ability had its effect |
| `blocked_by_character_id` | The character whose ability stopped this one's kill, saved with the step the Storyteller confirmed. Trouble Brewing rows carry the blocker in `outcome` (`blocked_by_monk` / `blocked_by_soldier`), and this column is empty for them |
| `outcome` | For the Demon's kill: `kill_succeeded`, `blocked_by_monk`, `blocked_by_soldier`, `mayor_redirect`, `poisoned_no_effect`, and for more scripts `blocked` (another ability stopped it), `exorcised` (the Exorcist stopped it) and `no_action` (the character did nothing that night); otherwise `recorded` or `not_triggered` |

### `suspicion_picks.csv`: who players suspected

Players with no night ability pick who they think is evil. `player_id` suspected
`suspected_player_id` in `phase`. Compare with the suspect's real alignment to see how beliefs
improve over a game. Covers only players without a night action that night.

### `status_effects.csv`

`player_id` had `effect` (`poisoned`, `protected`, `drunk`, `master`, `red_herring`; for more scripts also `safe`, `appears_dead`, `grandchild`, `used`, `exorcised`) in `phase`,
caused by `source_player_id`. `source_character_id` is the character whose ability caused it (filled in for older games too: `poisoner`, `monk` and `butler` for a `poisoned`, `protected` or `master` row that names its `source_player_id`; empty when no character caused it, e.g. the Storyteller's own poisoning), `ends_phase` the phase it wore off (empty if it did not end on a set phase), and `step_action_id` the confirmed night step that wrote the row.

### `info_given.csv`: everything a phone was told

| Column | Meaning |
|---|---|
| `player_id`, `phase` | Who was told, when |
| `info_type` | `role`, `role_reminder`, `minion_info`, `demon_info`, `number`, `character`, `two_players_one_character`, `grimoire`, and for more scripts `characters` (a list of characters) and `players` (a list of players) |
| `shown_player_1_id`, `shown_player_2_id`, `shown_character_id`, `shown_number` | What was shown |
| `info_text` | The words on the phone |
| `info_is_true` | `true`, `false` or `n_a`: whether the info matched the real game state |
| `registered_as_note` | The Storyteller's note, e.g. the Recluse registering as evil |
| `sent_at`, `released_at` | When it was written and when the phone could see it |

### `role_changes.csv`

`player_id` changed from `from_character_id` to `to_character_id` in `phase`; `cause` is
`starpass`, `scarlet_woman`, `other` or, for more scripts, `ability` (a character's own ability changed them).
`source_character_id` is the character whose ability caused the change (filled in for older games too: `imp` for a `starpass`, `scarletwoman` for `scarlet_woman`; empty for `other`), and `step_action_id` the confirmed night step that wrote the row.

### `deaths.csv`

`player_id` died in `phase` of `cause` (`demon_kill`, `execution`, `slayer_shot`,
`starpass_self_kill`, `virgin_trigger`, `other`, or for more scripts `ability`); `caused_by_player_id` where known.
`source_character_id` is the character whose ability killed them (`imp`, `slayer`, `virgin`; filled in for older games too). It is empty for an execution or `other`, and for a Demon kill saved by day when there was not exactly one living Demon (older rows were all filled in as `imp`, so for those it is not empty). `step_action_id` is the confirmed night step that wrote the row.

### `game_characters.csv`: which characters were in each game's pool

| Column | Meaning |
|---|---|
| `game_id`, `character_id` | The game and one character of its script |
| `in_pool` | True if the character was in the game's pool, false if left out; empty when no character was left out of the pool (and for older games) |

### `revivals.csv`: players brought back to life

`player_id` was revived in `phase` by `source_character_id`'s ability; `step_action_id` is the confirmed night step that wrote the row.

### `nominations.csv`: one row per nomination

| Column | Meaning |
|---|---|
| `nominator_id`, `nominee_id`, `phase`, `created_at` | Who nominated whom, when |
| `vote_count` | Yes votes |
| `alive_count`, `threshold_needed` | Living players, and votes needed |
| `on_the_block` | Had enough votes to be executed at the time |
| `executed` | Was executed |
| `voting_started_at`, `voting_closed_at`, `voting_order` | Online games: when the phone vote ran, and who voted in which order (seat ids, starting after the nominee) |

### `votes.csv`: one row per voter per nomination, **full-logging games only**

`voter_id`, `voted_yes`, `was_ghost_vote`, `voted_at`. In `light` games this file has no rows for
that game; use `nominations.vote_count`. In online games `voted_at` is when the player tapped;
it is empty for a turn that ran out (counted as no) and for votes the Storyteller entered.

### `chat_messages.csv`: online games, every message

| Column | Meaning |
|---|---|
| `game_id`, `phase`, `created_at` | Which game, day (or night, for the Storyteller), and when |
| `sender_player_id` | Who wrote it; empty for the Storyteller and for notices |
| `conversation_id` | Empty: the town square, read by everyone. Otherwise a private chat (see below) |
| `kind` | `message`, or `private_notice` ("A and B are talking privately", posted the first time a private chat is used each day) |
| `body` | What was written, as typed (up to 500 characters) |

Private messages were readable only by their members during the game, the Storyteller included.

### `conversations.csv`, `conversation_members.csv`: private chats

One row per private chat, and one per member (2 or 3 players): `conversation_id`, `player_id`.

### `day_abilities.csv`

Slayer shots and Virgin triggers: `player_id`, `character_id`, `target_id`, `result`
(`slayer_hit`, `slayer_miss`, `virgin_triggered`, `no_effect`).

### `events.csv`: the audit log

One row for everything that happened, in order: `at`, `phase`, `actor` (`st` or `seat:<id>`),
`type`, and `payload` (details as JSON). Use it when the other files don't answer a question,
e.g. timer use (`type = timer`) or the Storyteller overriding poison (`poison_set`).

### `players.csv`, `characters.csv`, `scripts.csv`, `script_characters.csv`

Lookups: player names, and each character's name, team and ability text.

## Left out on purpose

Seat tokens, codes and channel names. They are secrets, not game data.

## Caveats for analysis

0. **Online and in-person games differ.** Online, players type instead of talk and vote in a
   fixed order on a 10-second clock. Compare like with like (`games.play_mode`), or test whether
   the mode itself changes outcomes.

1. **Votes per person exist only for `full` games.** `light` is the default.
2. **Experience is not recorded.** Games played so far in this group can be counted from
   `player_games.csv`; experience before the app cannot.
3. **Poison after the Poisoner dies.** By the rules poison ends the moment the Poisoner is out
   of play (dead, or turned into the Imp). The app follows this from 2026-12-08: for a night the
   Poisoner died in, `was_poisoned` is false for characters that act after the Demon and stays
   true for those that acted before it. `status_effects` still has the `poisoned` row for that
   night, because the poison did exist for part of it, so do not read that row alone as
   "poisoned all night and next day". Games played before that date kept the target poisoned
   until the next dusk; check those by hand.
4. **Spoken claims are not recorded.** What a player said their role was never reaches the app.
5. **The Storyteller can override.** Kills, poison and info can all be set by hand; `events.csv`
   shows when.
