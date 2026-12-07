# The table screen, the day timer and player notes: design

The approved look is in [2026-12-07-table-timer-notes-mockup.html](2026-12-07-table-timer-notes-mockup.html)
(open it in a browser). Where this document and the mockup disagree about the look, the mockup wins.

## Why

At a real table, everyone can see who is dead, who still has a ghost vote and where people sit.
The app hides that on the Storyteller's screen, so players have to ask. A screen the whole room
can see (a TV, or a button on each phone) answers it without the Storyteller saying a word. A
day timer everyone can see keeps the day moving. Private notes save players from juggling a
second app or a scrap of paper.

The Storyteller still makes every call. These screens only show what is already public.

## Goals

- **A table screen** anyone at the table can open: seats in order, each player alive or dead,
  and whether a dead player's ghost vote is still ready. Made for a TV or laptop across the room.
- **The same table on every phone**, behind a small "Table" button, in case there is no TV.
- **A day timer** the Storyteller starts, lengthens, shortens or ends. It shows on the table
  screen and on every phone, and keeps running if the Storyteller's device sleeps.
- **Private notes** on each phone, behind a small "Notes" button: one line per player and a
  free box.
- **Fixing a missed death**: the Storyteller can mark any living player dead from the grimoire
  list at any time, and undo it the same phase.
- **Small games**: a game can be made for 3 or 4 players, for trying the app with a few people.

## Non-goals

- Nominations and votes on the table screen. Voting stays verbal; the Storyteller enters the
  result as now.
- Tapping the table screen. It is for looking at. Everything on it changes from the
  Storyteller's own screen.
- A circular table on the Storyteller's screen. The grimoire stays a list.
- Showing characters at the end of the game.
- Notes saved on the server, shared notes, or notes after the game has ended.
- A pause button for the timer.
- Any change to the existing sky, colours, fonts, wording or button places on screens that
  exist today, beyond the additions listed here.

## Anti-goals

- **The table shows anything secret.** No character, team or alignment ever reaches it, and it
  never shows a death before the Storyteller taps Dawn. It must not hint at who has or hasn't
  answered a night prompt.
- **Phones that differ.** The timer and the two buttons look the same on every phone.
- **Hiding a card.** A waiting "Tap to reveal" always wins over the table and notes.
- Sound or vibration, including when the timer ends.

## Approaches

**The timer**
- *Picked: the server stores when the timer ends; each screen counts down to that moment on its
  own.* Every screen agrees, a refresh loses nothing, and the Storyteller's device can sleep.
  Changing the time is one small update.
- The Storyteller's device sends a tick each second. Rejected: it stops when that device sleeps.
- Each device starts its own countdown when told "start". Rejected: screens drift apart and a
  refresh loses the timer.

**The table**
- *Picked: one read-only view of the public facts, served to the TV by room code and to phones
  inside their normal update.* One piece of server code decides what is public, so the TV and
  the phones can never disagree, and no secret can reach either.
- The TV joins as a pretend player. Rejected: a fake seat in the data, and a seat's update
  carries things a TV shouldn't have.

**Notes**
- *Picked: kept in the phone's own storage.* Truly private, nothing new in the database.
- Saved on the server. Rejected: private notes would sit in the database, for the small gain of
  surviving a phone swap.

## The design

### What the table knows (one server function)

`tableView(db, gameId)` in a new `src/server/table.ts` returns only:

```ts
type TableView = {
  roomCode: string;
  status: 'lobby' | 'setup' | 'in_progress' | 'ended';
  phase: string | null;                       // 'N1', 'D3'; null before the game starts
  seats: { seatNumber: number; name: string; dead: boolean; ghostVoteUsed: boolean }[]; // seat order
  timer: { endsAt: string } | null;           // ISO time; only by day
  now: string;                                // the server's clock, ISO
  winningTeam: 'good' | 'evil' | null;        // once ended
};
```

- **The night rule.** By night, `dead` is "was dead at dusk" (the dusk row in `night_prompts`,
  as `lifeOf` in `src/server/phone.ts` does today; share that rule, don't copy it). By day it is
  the seat's real state. So a night kill, or a death the Storyteller marks during the night,
  appears when Dawn is tapped.
- No seat ids, player ids, characters or channel names are in it.
- A seat the table shows as alive always reports `ghostVoteUsed: false`, so a ghost vote
  changed during the night can't give away tonight's death.
- In the lobby and setup, seats are the players who have joined so far, in seat order.

### How screens get it

- **TV:** `GET /api/rooms/[roomCode]/table` returns the `TableView` for the newest game with
  that room code, plus `channelKey`, the table's own doorbell channel. No sign-in: it is the
  same public reach as the join screen's routes. Because it goes by room code, the TV follows
  on to the next game made with the same code.
- **Phones:** `GET /api/games/[gameId]/me` gains a `table: TableView` field on the in-progress
  screens (`reveal_ready`, `prompt_ready`, `waiting`). No second request.
- **Live updates:** a new `games.table_channel_key` (made like `st_channel_key`). Every change
  to something the table shows also rings the table's channel: dusk, dawn, deaths and their
  undos, ghost votes, the timer and the end of the game. The TV page also polls every 4
  seconds, like the phones, so it works without the doorbell.

### The table screen (TV)

- A new page, `/table/[roomCode]`. `/table` alone asks for the room code (like `/join`), so a TV
  browser only has to reach a short address.
- The Storyteller's screen shows the table link next to the existing "open on another device"
  link, with one line: "For a TV or shared screen. Shows no characters."
- The page uses the existing `Sky` (night or day from the phase) and the existing fonts and
  colours. On top of it, the seats sit on an oval, seat 1 at the top, clockwise:
  - **alive:** a dark disc with a gold ring and the seat number in gold; the name below in
    parchment.
  - **dead:** a headstone (dusk fill, mist outline, a small cross); the name below in red, not
    crossed out.
  - **ghost vote ready:** a small parchment ghost right after the name. Used: no ghost.
  - By day, every name gets the dark pill backing the app already uses on the bright sky.
  - The red is `#d4453a`, a little brighter than `blood-bright`, so it reads across a room.
- The middle of the oval shows the day or night label ("DAY 3") and, by day, the timer on a
  dark backing. "Time's up" replaces the digits at zero.
- Lobby and setup: the middle shows the room code, large, and "Join at <site address>/join".
- Ended: the middle shows "Good wins" or "Evil wins"; seats stay as they finished.
- Sized for 5 to 15 seats on a 16:9 screen; long names are cut with an ellipsis.
- Also readable without the picture: the same facts as a visually hidden list.

### The phone

- **The timer** sits under the player's name on the shared screen (`SharedScreen`), on a dark
  pill, whenever a timer is set. Same place on every phone.
- **Two small buttons**, "Table" and "Notes", in the bottom area of the waiting screen, in the
  existing chip style. They are not shown while a "Tap to reveal" button is there, or while a
  card or prompt is open.
- **Table** opens the same table, drawn tall for a phone, over the same sky, with a "Back"
  button. Its header shows the phase and the timer.
- **Notes** opens the notes over the same sky, with a "Back" button.
- If a "Tap to reveal" arrives while either is open, the phone returns to the main screen by
  itself. Everyone gets a card at the same moments, so this gives nothing away.

### Notes

- One line per player (seat number, name, a short note: 60 characters) and one free box (2,000
  characters). The player's own row says "(you)" and has no note field. Dead players' names are
  red, as on the table.
- Saved as typed in the phone's local storage under one key, per game, keyed by seat number.
  Only the 5 most recent games are kept.
- A line at the bottom: "Only on this phone. Nobody else sees it."
- Nothing about notes is ever sent to the server.

### The timer

- A new column `games.day_timer_ends_at` (a time, empty when no timer).
- `POST /api/games/[gameId]/st/timer`, Storyteller only, by day only:
  - `{ action: 'start', minutes }` (1 to 60): ends that many minutes from now.
  - `{ action: 'add', seconds }` (60 or -60): moves the end. Adding to a finished timer counts
    from now. It never goes earlier than now.
  - `{ action: 'end' }`: ends now, so every screen shows "Time's up".
  - `{ action: 'clear' }`: removes the timer from every screen.
- Dusk and ending the game clear the timer.
- At zero nothing else happens. The Storyteller taps Dusk as now.
- Each change is logged as a `timer` event and rings the phones, the Storyteller and the table.
- **Storyteller's screen:** a "Day timer" box at the top of the day panel.
  - Not running: a minutes stepper (starts at 5; the last length used is remembered on that
    device) and "Start".
  - Running: the time left, "−1 min", "+1 min", "End now".
  - Finished: "Time's up", "Start again", "Hide".
- **Counting down:** a screen works out the gap between its clock and the server's from `now`,
  then counts to `endsAt` itself, so a phone with a wrong clock still agrees with the rest.
  Shown as `m:ss`.

### Fixing a missed death

- Each living seat in the grimoire list gets a "Mark dead" chip, in any phase.
- By day it asks "How did they die?": **"The Demon, last night"** or **"Another way"**.
  - "The Demon, last night" saves the death under today with the cause `demon_kill`.
  - "Another way" saves it under today with the cause `other` (what "Mark a death" does now).
  - The Scarlet Woman question appears as it does in the day panel today.
- By night it marks the death with the cause `other` without asking; a Demon kill at night still
  goes through the kill box.
- A seat whose death was saved in the current phase gets an "Undo death" chip. Undo accepts a
  `demon_kill` death only when it was saved in a day phase (a real night kill is still undone in
  the kill box).
- The existing "Mark a death (other cause)…" box in the day panel stays as it is.

### Small games (3 or 4 players)

Added after the first approval, at the user's request ("allow a lobby to be started with only
3 players").

- The player count goes from 3 to 15 (it was 5 to 15): on the new-game screen, on the server,
  and in the database's own check.
- The official rules have no setup for fewer than 5, so these are the app's own:
  - "Draw from the bag" gives 2 Townsfolk and the Imp for 3 players, and 3 Townsfolk and the Imp
    for 4.
  - The Storyteller can swap in any characters. The only rule checked is exactly one Demon
    (plus the rules that apply at every size: no character twice, the Drunk's shown Townsfolk,
    and so on).
- A game for 3 or 4 is always saved as a practice game, so it stays out of the stats unless
  "Include practice games" is ticked. The new-game screen shows the practice box ticked and
  locked, with the line "Under 5 players isn't an official game size, so it's saved as practice."
- Nothing else changes: the win hints (the final two), the Scarlet Woman's 5-alive rule and the
  7-player evil team info already depend on the numbers at the table.

### Data and export

- One migration adds `games.table_channel_key` and `games.day_timer_ends_at`. A second widens
  the player-count check to 3 to 15. Both are safe for the code that is live now, so they can be
  pushed before the new code is deployed.
- `table_channel_key` joins the list of secret columns the CSV export leaves out.
- `day_timer_ends_at` appears in `games.csv` and is always empty there (ended games only).

## Constraints

- Follow `AGENTS.md`: read the Next.js docs in `node_modules/next/dist/docs/` before writing
  page or route code.
- All responses stay `Cache-Control: no-store`.
- No vibration, no sound.
- The full test suite, lint and the e2e game must pass. The e2e game also opens the table page
  and checks it never shows a character name.

## Left to the builder

- The exact geometry of the oval and how seats scale from 5 to 15.
- Component and file names, and how the table drawing is shared between the TV and the phone.
- How rings reach the table channel (in each place, or in one shared helper).
- Who a late "The Demon, last night" death is credited to (`caused_by_player_id`): the living
  Demon if there is exactly one, otherwise empty.
