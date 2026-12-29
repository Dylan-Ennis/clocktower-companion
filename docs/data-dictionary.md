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
- **Alignment** is `good` or `evil`. **Team** is `townsfolk`, `outsider`, `minion`, `demon` or `traveller`.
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
| `player_count` | Regular seats in the original setup |
| `is_practice` | True for practice games: leave these out of stats |
| `winning_team` | `good` or `evil` |
| `win_reason` | How it ended (see `games.win_reason`) |
| `final_day` | The day number the game ended on |
| `player` | The player's name |
| `player_alias` | "Player 3": the same person in every game, for sharing without names |
| `seat_number` | Their seat, clockwise from 1 |
| `starting_character`, `starting_team`, `starting_alignment` | What they were dealt |
| `starting_edition` | The character's edition (`tb`, `bmr` or `snv`). Traveller seats use `shared`. Empty if nothing was dealt |
| `final_character`, `final_alignment` | What they ended as (differs after a starpass or the Scarlet Woman) |
| `won` | True if their final alignment is the winning team |
| `survived` | True if alive at the end. Empty for a Traveller who left the table |
| `died_in_phase`, `death_cause` | When and how they died if they ended the game dead. See `deaths.csv` for the death history |

## One file per table

### `games.csv`: one row per game

| Column | Meaning |
|---|---|
| `id`, `group_id`, `script_id` | The game, its group, its script |
| `room_code` | The four-letter code players typed (reused by "New game") |
| `storyteller_player_id` | Who ran it |
| `player_count` | Regular seats in the original setup (3 to 15) |
| `townsfolk_count`, `outsider_count`, `minion_count`, `demon_count` | How many of each kind were dealt |
| `traveller_count` | Travellers still at the table when the game ended |
| `status` | `ended` for every exported game |
| `started_at`, `ended_at`, `created_at` | Times |
| `current_phase` | The phase the game was in when it ended |
| `winning_team` | `good` or `evil` |
| `win_reason` | `demon_executed`, `demon_killed_by_slayer`, `mayor_win`, `saint_executed`, `final_two_by_kill`, `final_two_by_execution`, `final_two`, `other`. On the Mastermind's extra day, `mastermind_good_executed` means a good player was executed (evil wins), `mastermind_evil_executed` means an evil player was executed (good wins), and `mastermind_no_execution` means nobody was executed (good wins) |
| `final_day`, `final_alive_count` | Day number and players alive at the end |
| `is_practice` | Practice game: leave out of stats |
| `logging_level` | `light` or `full`. **Only `full` games have a row per voter in `votes.csv`** |
| `play_mode` | `in_person` (talking and voting out loud) or `online` (votes and chat on the phones; always `full`) |
| `notes` | The Storyteller's note on the ending |
| `day_timer_ends_at` | Last day timer's end time, if one was running |
| `info_view_mode` | Always `view_once` |

To find the Mastermind's extra day, look in `status_effects.csv` for the game's `used` row with
`source_character_id = 'mastermind'` and a filled `ends_phase`. `phase` is the day the last living
Demon died by execution. `ends_phase` is the extra day. For example, a row from `D2` ending in `D3`
points to `D3`. Match that phase and `game_id` in `phases.csv` for the day's times.

### `game_setup.csv`: one row per game

| Column | Meaning |
|---|---|
| `demon_bluff_1`, `_2`, `_3` | The three characters the Demon was told are not in play (games of 7+) |
| `red_herring_player_id` | The Fortune Teller's red herring |
| `drunk_shown_character_id` | The role shown at setup, either the Drunk's Townsfolk or the Lunatic's Demon |
| `baron_in_play` | Legacy flag for whether a character who can change the Outsider count was dealt, such as the Baron or Godfather |
| `outsider_shift` | Change from the usual Outsider count for this player count, with the opposite change in Townsfolk. Positive adds Outsiders and negative removes them. The Baron adds 2 and the Godfather can add or remove 1. Zero if no character in play can shift the count. Empty if a shifting role's setup counts match none of its shifts, or in older 3–4 player games with the Baron |

### `seats.csv`: one row per player per game

| Column | Meaning |
|---|---|
| `id`, `game_id`, `player_id`, `seat_number` | The seat |
| `starting_character_id`, `starting_alignment` | Dealt role |
| `current_character_id`, `current_alignment` | Role when the game ended |
| `final_character_id`, `final_alignment` | Role at the end, set when the game is ended |
| `drunk_shown_character_id` | The Townsfolk shown to the Drunk or the Demon shown to the Lunatic |
| `is_alive`, `survived` | Actual life state, even if the table thought they were dead. For a player who left and never returned, `is_alive` is their last recorded life state and `survived` is empty |
| `died_in_phase`, `death_cause` | When and how they died if they ended the game dead. See `deaths.csv` for the death history |
| `ghost_vote_used` | True if they spent their one vote while dead |
| `experience_note` | **Never filled in today** |
| `is_traveller` | True for a Traveller seat. The `traveller_joined` event records its role name |
| `traveller_type` | The official Traveller's id (`bureaucrat`, `thief`…). Empty for a Custom Traveller, for one added before this was recorded, and for everyone else |
| `released_at` | Set when the Storyteller reserves a seat, releases it for another phone, or removes its player during play. Claiming the seat clears this timestamp |

### `phases.csv`: one row per night or day

`phase`, `started_at`, `ended_at`, `alive_count_at_start`. Use it for how long days and nights took.

### `night_prompts.csv`: what each phone was asked each night

Every seat gets one prompt at dusk, so nobody can tell who really woke.

| Column | Meaning |
|---|---|
| `seat_id`, `phase`, `kind` | Whose prompt, when; `dusk` or `triggered` (Ravenkeeper) |
| `character_id`, `acting_character_id` | Their real role and the role they act as. The Drunk and Lunatic act as their shown roles |
| `alive_at_dusk` | Alive when night fell |
| `record_as` | `night_action` (a real ability) or `suspicion` (a guess at who is evil) |
| `st_poisoned` | The Storyteller's own poisoned call for this seat tonight, if they made one |
| `sent_at`, `submitted_at`, `closed_at` | When the row was written, answered, and closed. For time to answer, subtract `released_at` from `submitted_at` on held prompts, or `sent_at` on prompts shown right away |
| `title`, `header`, `allow_self`, `preset` | The wording and rules of the prompt |
| `choose_count` | How many players the prompt asks for, from 0 to 3. Zero means no players are needed, as on a character-only prompt |
| `optional` | True if the phone accepts "nobody" as a submitted answer. Defaults to false |
| `choose_character` | True if the prompt asks for a character from the full script list. Defaults to false |
| `targets_must_be` | `any` (default), `alive` or `dead`, going by who looked alive to the table at dusk |
| `not_seat_ids` | Excluded `seats.id` values as a JSON array, e.g. last night's pick. An empty list means no extra exclusions |
| `waits_for_seat_id` | The other `seats.id` this prompt waits on. Empty if the phone can see it right away |
| `released_at` | When a held prompt first became visible after the other seat answered or the Storyteller let it through. Empty for immediate prompts and held prompts that never opened |

### `night_actions.csv`: abilities used at night

| Column | Meaning |
|---|---|
| `player_id`, `phase`, `character_id_used` | Who acted, when, as what |
| `target_1_id`, `target_2_id`, `target_3_id` | First, second and third players chosen, as `players.id`. Unused slots are empty |
| `target_character_id` | The character chosen (`characters.id`), either on its own or alongside a player choice |
| `prefill_key` | The app's suggested result saved as text at confirmation. Comparing it with the current suggestion lets the app flag the step as out of date. Empty when there is no saved suggestion |
| `was_poisoned`, `was_drunk` | Whether the app counted them as poisoned or drunk that night (see caveat 3) |
| `ability_worked` | Whether the ability had its effect |
| `blocked_by_character_id` | The character whose ability stopped this one's kill, saved with the step the Storyteller confirmed. Trouble Brewing rows carry the blocker in `outcome` (`blocked_by_monk` / `blocked_by_soldier`), and this column is empty for them |
| `outcome` | For the Demon's kill: `kill_succeeded`, `blocked_by_monk`, `blocked_by_soldier`, `mayor_redirect`, `poisoned_no_effect`, and for more scripts `blocked` (another ability stopped it), `exorcised` (the Exorcist stopped it) and `no_action` (the character did nothing that night); otherwise `recorded` or `not_triggered` |

### `suspicion_picks.csv`: who players suspected

Players with no night ability pick who they think is evil. `player_id` suspected
`suspected_player_id` in `phase`. Compare with the suspect's real alignment to see how beliefs
improve over a game. Covers only players without a night action that night.

### `status_effects.csv`

`player_id` had `effect` in `phase`. The effects are `poisoned`, `protected`, `drunk`, `master`,
`red_herring`, `safe`, `appears_dead`, `grandchild`, `used` and `exorcised`. `source_player_id`
identifies the player who caused it. `source_character_id` names the character whose ability caused
it and is empty for effects like the Storyteller's own poisoning. For older rows with a source player,
`poisoned`, `protected` and `master` were filled in with `poisoner`, `monk` and `butler` respectively.
`step_action_id` links to the confirmed step in `night_actions.csv` when one wrote the row.

For a timed effect, `ends_phase` is the last phase in its window, including that phase. A Courtier's
`drunk` row from `N2` with `ends_phase = 'D4'` covers `N2` through `D4`. If the end is empty, most
effects last only their own phase. Night poison with an empty end also covers the day immediately
after it. `ends_phase = 'D99'` is poison or drunkenness the Storyteller set by override: it lasts until
they take it off, which moves `ends_phase` back. The `used`, `grandchild`, `appears_dead` and `red_herring` marks have no phase cutoff in
the effect rules. The Mastermind's `used` row also uses `ends_phase` to name its extra day.

Some effects stop counting if their source dies, changes character, or becomes drunk or poisoned.
A revival can end earlier effects or reset a `used` mark. The Pukka's previous poison also ends
when its next step is confirmed, which can add a fresh row to carry it forward. An effect row can
stay in the export after it stops counting (see caveat 3 for the Poisoner).

### `info_given.csv`: everything a phone was told

| Column | Meaning |
|---|---|
| `player_id`, `phase` | Who was told, when |
| `info_type` | `role`, `role_reminder`, `minion_info`, `demon_info`, `number`, `character`, `two_players_one_character`, `grimoire`, and for more scripts `characters` (a list of characters) and `players` (a list of players) |
| `shown_player_1_id`, `shown_player_2_id`, `shown_character_id`, `shown_number` | What was shown in the single-value fields. For `players` these hold up to the first two players and the character they were said to have, if any. For `characters`, `shown_character_id` holds the first character |
| `shown_player_ids` | Ordered list of `players.id` for a `players` answer or the Minions shown in fake `demon_info` |
| `shown_character_ids` | Ordered list of `characters.id` for a `characters` answer or the bluffs shown in fake `demon_info` |
| `step_action_id` | The `night_actions.id` of the confirmed step that produced the info, when applicable. Undoing that step removes its info. A choice told to the Demon at dawn also links to the action it came from |
| `info_text` | The words on the phone |
| `info_is_true` | `true`, `false` or `n_a`: whether the info matched the real game state |
| `registered_as_note` | The Storyteller's note, e.g. the Recluse registering as evil |
| `sent_at`, `released_at` | When it was written and when the phone could see it |

The full lists are JSON arrays. Blank means no list was saved, as on older rows and other info
types. `[]` is a saved list with no entries. Fake `demon_info` stores both lists and leaves the
single-value fields empty. Real `demon_info` has neither list.

### `role_changes.csv`

`player_id` changed from `from_character_id` to `to_character_id` in `phase`; `cause` is
`starpass` (the Demon passed itself on: the Imp's self-kill, or the Fang Gu's jump to an Outsider), `scarlet_woman`, `other` or, for more scripts, `ability` (a character's own ability changed them).
`source_character_id` is the character whose ability caused the change (filled in for older games too: `imp` for a `starpass`, `scarletwoman` for `scarlet_woman`; empty for `other`, which includes a Storyteller's override), and `step_action_id` the confirmed night step that wrote the row.

### `deaths.csv`

`player_id` died in `phase` of `cause` (`demon_kill`, `execution`, `slayer_shot`,
`starpass_self_kill`, `virgin_trigger`, `exile`, `other`, or for more scripts `ability`); `caused_by_player_id` where known.
`source_character_id` is the character whose ability killed them. It is empty for an execution,
an exile or `other`, and for a Demon kill saved by day when the app could not identify a single other
living Demon. Older Demon kills and starpass deaths were filled in as `imp`, Slayer shots as
`slayer` and Virgin triggers as `virgin`. `step_action_id` links to the confirmed step in
`night_actions.csv` when one wrote the death.

`death_cause = 'ability'` in `seats.csv` and `player_games.csv` comes from `cause = 'ability'` here.
It covers deaths credited to an ability under the general cause code, such as an Assassin kill, a
Gambler dying after a wrong guess, or a Tinker death marked by the Storyteller. Use the death row's
`source_character_id` for the ability and `caused_by_player_id` for the player when known. Those
fields describe the death as recorded at the time.

When a Zombuul's first death only seems to happen, the app saves a `deaths.csv` row and a
`status_effects.csv` row with `effect = 'appears_dead'`. The table sees a death and the seat's
`is_alive` stays true at that point. Match the rows on `game_id`, `player_id`, `phase` and
`step_action_id`, counting two empty step IDs as a match. If several deaths match the same mark,
the earliest by `created_at` then `id` is the apparent one. The exported seat fields describe the
end of the game, after any later real death or revival.

### `game_characters.csv`: which characters were in each game's pool

| Column | Meaning |
|---|---|
| `game_id`, `character_id` | The game and one character of its script |
| `in_pool` | True if the character was in the game's pool, false if left out; empty when no character was left out of the pool (and for older games) |

### `revivals.csv`: players brought back to life

`player_id` was revived in `phase` by `source_character_id`'s ability; `step_action_id` is the confirmed night step that wrote the row.
Both are empty when the Storyteller brought the player back by override. That row cancels the
player's deaths saved before `created_at` (which is empty for revivals saved before the column existed).
The cancelled `deaths.csv` rows stay in the export, so leave them out when counting deaths.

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

### `exiles.csv`: one row per call to exile a Traveller

An exile is the whole table's decision. It is not a nomination or an execution, so it never appears in `nominations.csv`.

| Column | Meaning |
|---|---|
| `traveller_id`, `called_by_id`, `phase` | Whose exile, who called it, which day. `called_by_id` is empty when the Storyteller called it or didn't say who did |
| `support_count` | How many supported it |
| `player_count`, `needed` | Everyone at the table when it was called, alive or dead, and how many had to support it (at least half) |
| `outcome` | `passed` (they died, see `deaths.csv`), `passed_survived` (an ability kept them alive), `failed`, or `cancelled` (the game ended, or they left or died another way first) |
| `opened_at`, `closed_at` | When it was called and settled. The same moment for a show of hands |

### `exile_supports.csv`: one row per answer, **online games only**

`exile_id`, `player_id`, `supported`, `answered_at`: each player's last answer. No row means they
didn't answer, or left the table before it closed; neither counts as support.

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

`game_id` and `phase` tell you when and where. `player_id` and `character_id` identify the player
and ability, and `target_id` identifies the player targeted when there is one.

- `slayer_hit`, `slayer_miss`, `virgin_triggered` and `no_effect` cover Slayer shots and Virgin triggers.
- `execution_survived` records an execution that a character's ability stopped from killing a
  player who looked alive. `player_id` is the survivor, `character_id` is the character that saved
  them, and `target_id` is empty. The nomination still has `executed` set.
- `gossip_true`, `gossip_false` and `gossip_unsure` record the Storyteller's judgment of a Gossip
  statement. A true statement can cause a death the following night.
- `moonchild_pick` records a Moonchild's choice after their death. `player_id` is the Moonchild
  and `target_id` is the player they chose from those the table saw as alive.

To see whether the Gossip or Moonchild caused a death, look in `deaths.csv` the following night
for their `source_character_id` and `caused_by_player_id`.

### `events.csv`: the audit log

`seat_departed` and `traveller_departed` record removals during play. `seat_returned` records when the Storyteller restores a seat for the same player to claim again.

One row for everything that happened, in order: `at`, `phase`, `actor` (`st` or `seat:<id>`),
`type`, and `payload` (details as JSON). Use it when the other files don't answer a question,
e.g. timer use (`type = timer`) or the Storyteller overriding poison (`poison_set`).

`type = storyteller_override` is a manual change by the Storyteller, not something the game did. The
row's `at` and `phase` say when (`phase` is empty before the start). Its `payload` holds `seatId` and
`playerId` (whom), `field` (what), and `old` and `new`:

| `field` | `old` and `new` |
|---|---|
| `life` | `alive`, `dead` or `looks_dead` |
| `role` | `characterId`, `alignment` and `shownCharacterId` (who they think they are, or null) |
| `twin` | the other twin's seat id, or null for no pair; `seatId` is the player whose character makes the pair |
| `poisoned`, `drunk` | true or false |
| `red_herring` | the seat id of the red herring |
| `ghost_vote` | `ready` or `used` |

A death by override also has a `deaths.csv` row with `cause = 'other'`, in the same phase. One set
before the start is saved in `N1`. To study only what the game did, leave out games or players with
an override row.

### `players.csv`, `characters.csv`, `scripts.csv`, `script_characters.csv`

Lookups: player names, and each character's name, team and ability text.

In `characters.csv`, `action_type` can be `choose_character` for a character-only choice, as for
the Courtier, or `choose_player_and_character` for one player and a character, as for the Gambler.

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
