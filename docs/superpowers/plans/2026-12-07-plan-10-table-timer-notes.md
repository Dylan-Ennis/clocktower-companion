# Plan 10: The table screen, the day timer and player notes

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public table screen (TV and phone), a day timer the Storyteller controls, private notes on each phone, a way to mark a missed death from the grimoire, and games for 3 or 4 players.

**Architecture:** One server function, `tableView()`, decides what is public (seats, names, alive or dead by the dusk rule, ghost votes, phase, timer). The TV reads it by room code; phones get it inside `/me`. The timer is one end time stored on the game; every screen counts down to it itself, corrected by the server's clock. Notes live only in the phone's local storage. One SVG component draws the table for both the TV and the phone.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind 4, Postgres (PGlite in tests), Vitest 4, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-07-table-timer-notes-design.md` (look: `docs/superpowers/specs/2026-12-07-table-timer-notes-mockup.html`)

## Global Constraints

- The table never receives a character, team, alignment, seat id, player id or channel name, and never shows a death before Dawn.
- A seat the table shows as alive reports `ghostVoteUsed: false`.
- Every phone shows the same timer and the same two buttons. A waiting "Tap to reveal" wins over the table and notes.
- No sound, no vibration, also when the timer ends. At zero nothing happens by itself.
- No change to the sky, colours, fonts, wording or button places of existing screens beyond what the spec lists.
- Notes are never sent to the server.
- All responses stay `Cache-Control: no-store` (use `json()` and `handle()` from `src/server/http.ts`).
- `AGENTS.md`: read the relevant guide in `node_modules/next/dist/docs/` before writing page or route code.
- Dead names on the table use `#d4453a`. Table and phone polls are 4000 ms.
- Run unit tests with `npx vitest run --configLoader runner <path>`; the whole suite with `npm test`; browsers with `npm run e2e` (no dev server may be running on this folder).

## Review Focus

1. A ghost vote changed at night for a player killed tonight shows in the table's data before dawn. (Task 1 test.)
2. A phone whose clock is hours wrong shows a different time left. (Task 4 test.)
3. The room code is reused: the TV must move to the new game, and still show a finished game's result while there is no new one. (Task 1 test.)
4. "The Demon, last night" when no Demon, or two, is alive: the death must still save, credited to nobody. (Task 3 test.)
5. A card arrives while a player is typing a note: the note typed so far must be kept. (Task 6 e2e step.)

---

### Task 1: What the table knows

**Files:**
- Create: `supabase/migrations/20261207000001_table_and_timer.sql`, `src/server/table.ts`, `src/server/table.test.ts`
- Modify: `src/server/phone.ts` (export the rule), `src/server/night.ts` (`NightGame`, `lockNightGame`, `everyone`), `src/server/day.ts` (`everyone`, `setGhostVote`), `src/server/endGame.ts`, `src/server/export.ts` (`SECRET_COLUMNS`)
- Test also: `src/server/day.test.ts`, `src/server/endGame.test.ts`, `src/server/night.test.ts`, `src/server/export.test.ts`

**Interfaces — Produces:**
- Migration: `games.table_channel_key text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')` with a unique index (as `st_channel_key` in `20261202000001_night.sql`), and `games.day_timer_ends_at timestamptz` (nullable).
- `publiclyAlive(phase: string | null, isAlive: boolean, aliveAtDusk: boolean | null): boolean` in `phone.ts`: by night `aliveAtDusk ?? true`, otherwise `isAlive`. `lifeOf` uses it.
- In `table.ts`:
  ```ts
  export type TableSeat = { seatNumber: number; name: string; dead: boolean; ghostVoteUsed: boolean };
  export type TableView = {
    roomCode: string; status: 'lobby' | 'setup' | 'in_progress' | 'ended'; phase: string | null;
    seats: TableSeat[]; timer: { endsAt: string } | null; now: string; winningTeam: 'good' | 'evil' | null;
  };
  export async function tableView(db: Db, gameId: string): Promise<TableView>;          // NOT_FOUND if no game
  export async function tableByRoomCode(db: Db, roomCode: string): Promise<(TableView & { channelKey: string }) | null>;
  ```
  `now` and `endsAt` are ISO strings read from the database clock. `timer` is null unless the phase is a day and `day_timer_ends_at` is set. `tableByRoomCode` picks the newest game with that code (`order by created_at desc limit 1`, any status; `normalizeCode` the input).
- `NightGame` gains `table_channel_key: string`. Both `everyone` helpers, `setGhostVote` and `endGame` add it to their ring.

- [ ] **Step 1: Write the migration.**
- [ ] **Step 2: Write the failing tests** in `table.test.ts` (use `startedGame`, `toDay1`, `toDay2`, `createGame`/`joinGame` for the lobby):
  - lobby: `status 'lobby'`, `phase null`, `timer null`, seats are the joined players in seat order with `dead: false`.
  - day after a night kill (`toDay2(db, g, 'chef')`): the Chef's seat is `dead: true, ghostVoteUsed: false`; after `setGhostVote(..., true)` it is `ghostVoteUsed: true`.
  - the night rule: from D1, do what `toDay2` does up to and including `confirmKill` on the Chef (the Imp's prompt first), but stop before `dawn`: `tableView` still has the Chef `dead: false`; after `dawn` it is `true`.
  - a death marked at night (`markDeath` during N2) is hidden until `dawn`.
  - Review Focus 1: during N2, after `confirmKill` on the Chef, `setGhostVote(chef, true)`: the Chef's seat is still `{ dead: false, ghostVoteUsed: false }`.
  - nothing secret: `JSON.stringify(view)` contains no seat id, player id, character id or character name of any seat, and no `channel`; `Object.keys(view).sort()` equals the seven keys above; each seat has exactly the four keys.
  - ended: after `endGame`, `status 'ended'`, `winningTeam` set, seats as they finished.
  - `tableByRoomCode`: unknown code → `null`; `channelKey` equals `games.table_channel_key`; Review Focus 3: after `endGame` it still returns the ended game; after `createGame` with `previousGameId` (same code) it returns the new game.
- [ ] **Step 3: Write the failing ring tests:** in the existing files, the rings returned by `openNight`, `dawn`, `markDeath`, `undoDeath`, `setGhostVote` and `endGame` contain the game's `table_channel_key`.
- [ ] **Step 4: Run** `npx vitest run --configLoader runner src/server/table.test.ts src/server/day.test.ts src/server/night.test.ts src/server/endGame.test.ts src/server/export.test.ts`. Expected: FAIL (`table.ts` missing; ring assertions fail; the export test "never exports a column that looks secret" fails on `table_channel_key`).
- [ ] **Step 5: Implement** `publiclyAlive`, `table.ts`, the `NightGame` change, the four ring changes, and add `'table_channel_key'` to `SECRET_COLUMNS`.
- [ ] **Step 6: Run the same command.** Expected: PASS.
- [ ] **Step 7: Commit** `feat: the public table view and its own update channel`.

### Task 2: The day timer on the server

**Files:**
- Create: `src/server/timer.ts`, `src/server/timer.test.ts`, `src/app/api/games/[gameId]/st/timer/route.ts`
- Modify: `src/server/http.ts` (parser), `src/server/night.ts` (`openNight`), `src/server/endGame.ts`, `src/server/stView.ts`, `src/app/st/[gameId]/types.ts`

**Interfaces — Consumes:** `lockNightGame`, `NightGame.table_channel_key`, `requireDay` (`day.ts`), `tableView` (Task 1).
**Produces:**
- ```ts
  export type TimerAction =
    | { action: 'start'; minutes: number }   // whole number, 1 to 60
    | { action: 'add'; seconds: 60 | -60 }
    | { action: 'end' } | { action: 'clear' };
  export async function setDayTimer(db: Db, gameId: string, input: TimerAction): Promise<Rings>;
  ```
- `timerAction(v: unknown): TimerAction` in `http.ts` (BAD_REQUEST on anything else).
- `POST /api/games/[gameId]/st/timer`: `requireStoryteller`, `setDayTimer`, `ring`, `json({ ok: true })`.
- `StView.game` gains `timer: { endsAt: string } | null` and `now: string` (same meaning as in `TableView`).

Rules: day only (`requireDay`, else INVALID_STATE "It is not day"). `start` sets `now() + minutes`. `add` with no timer set → INVALID_STATE "Start the timer first"; otherwise the new end is `greatest(now(), greatest(day_timer_ends_at, now()) + seconds)`. `end` sets `now()`. `clear` sets null. Each logs an event `type: 'timer'`, payload `{ ...input }`, and rings every seat, the Storyteller and the table. `openNight` sets `day_timer_ends_at = null` when it leaves a day; `endGame` sets it null.

- [ ] **Step 1: Write the failing tests** (`toDay1`; read seconds left with `select extract(epoch from day_timer_ends_at - now()) from games`):
  - `start 5` → between 299 and 301 seconds left; `tableView(...).timer.endsAt` is set.
  - `add 60` → about 360; `add -60` twice → about 240.
  - `add -60` with under a minute left → between -2 and 0.5 (never earlier than now).
  - `end`, then `add 60` → about 60 (counts from now).
  - `clear` → null, `tableView(...).timer` null. `add` after `clear` → INVALID_STATE.
  - `start` with `0`, `61`, `2.5` → BAD_REQUEST. Any action at night → INVALID_STATE.
  - `openNight` after a running timer → null. `endGame` with a running timer → null.
  - the ring holds every seat's channel, the Storyteller's and the table's; an `events` row of type `timer` exists.
  - `stView(...).game.timer` matches.
  - `timerAction`: accepts the four shapes; rejects `{ action: 'add', seconds: 30 }`, `{ action: 'start' }`, `{}`.
- [ ] **Step 2: Run** `npx vitest run --configLoader runner src/server/timer.test.ts src/server/http.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the service, the parser, the two clears, the `stView` fields and the route.
- [ ] **Step 4: Run** the same command plus `src/server/night.test.ts src/server/endGame.test.ts src/server/stView.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: a day timer kept on the server`.

### Task 3: Marking a missed death (server)

**Files:**
- Modify: `src/server/day.ts` (`markDeath`, `undoDeath`), `src/server/stView.ts`, `src/app/st/[gameId]/types.ts`, `src/app/api/games/[gameId]/st/death/route.ts`
- Test: `src/server/day.test.ts`, `src/server/stView.test.ts`

**Interfaces — Produces:**
- `markDeath(db, gameId, seatId, opts: { scarletWomanTakesOver?: boolean; demonKill?: boolean })`.
- The death route reads `demonKill` with `bool(o, 'demonKill')` (absent means false).
- `StSeat` gains `undoableDeathId: string | null`: the id of this seat's death if `undoDeath` would accept it now.

Rules: `demonKill` at night → BAD_REQUEST "At night, a Demon kill goes through the kill box". By day it saves the death under the current day with cause `demon_kill`; `caused_by_player_id` is the one living seat whose current character's team is `demon` (not the victim), or null if there are none or several. `undoDeath` also accepts a `demon_kill` death when the current phase is a day (the phase match it already has keeps real night kills out).

- [ ] **Step 1: Write the failing tests:**
  - D1 `markDeath(soldier, { demonKill: true })`: a `deaths` row `{ phase: 'D1', cause: 'demon_kill', caused_by_player_id: <Imp's player> }`; the seat is dead with `death_cause 'demon_kill'`, `died_in_phase 'D1'`.
  - `undoDeath` on it: seat alive again, row gone.
  - Review Focus 4: mark the Imp dead (`other`, no Scarlet Woman takeover) so no Demon lives, then `markDeath(chef, { demonKill: true })` saves with `caused_by_player_id` null.
  - at night: `demonKill: true` → BAD_REQUEST.
  - a real night kill (`toDay2`) still can't be undone with `undoDeath` on D2 (INVALID_STATE).
  - `stView`: `undoableDeathId` is the death's id for a seat marked dead this phase, null for living seats, and null for that seat after the next `openNight`.
- [ ] **Step 2: Run** `npx vitest run --configLoader runner src/server/day.test.ts src/server/stView.test.ts`. Expected: FAIL (cause is `other`; `undoableDeathId` undefined).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: a late Demon kill can be marked and undone`.

### Task 4: Shared client logic (pure)

**Files:**
- Create: `src/lib/client/countdown.ts` + `countdown.test.ts`, `src/components/table/layout.ts` + `layout.test.ts`, `src/lib/client/notes.ts` + `notes.test.ts`

**Interfaces — Produces:**
- `countdown.ts`:
  - `clockOffset(serverNowIso: string, clientNowMs: number): number` (server minus client, ms)
  - `msLeft(endsAtIso: string, offsetMs: number, clientNowMs: number): number`
  - `formatLeft(ms: number): string` → `m:ss`, seconds rounded up; 0 or less → `"Time's up"`
- `layout.ts`:
  - `seatPositions(count: number): { x: number; y: number }[]`: unit oval, seat 1 at `(0, -1)`, clockwise
  - `shortName(name: string, max: number): string`: cut with `…` when longer than `max`
- `notes.ts`:
  - `NOTES_KEY = 'cc_notes'`, `NOTE_MAX = 60`, `FREE_MAX = 2000`, `GAMES_KEPT = 5`
  - `type GameNotes = { seats: Record<number, string>; free: string }`
  - `type StoredNotes = Record<string, GameNotes & { savedAt: number }>`
  - `withNotes(all: StoredNotes, gameId: string, notes: GameNotes, nowMs: number): StoredNotes` (pure: trims to the limits, keeps the 5 newest games)
  - `loadNotes(gameId: string): GameNotes` and `saveNotes(gameId: string, notes: GameNotes): void` (through `storage` in `src/lib/client/api.ts`; empty notes when nothing is stored)

- [ ] **Step 1: Write the failing tests:**
  - `formatLeft`: `272000 → '4:32'`, `59001 → '1:00'`, `1 → '0:01'`, `0 → "Time's up"`, `-5000 → "Time's up"`, `3600000 → '60:00'`.
  - Review Focus 2: a client clock 3 hours ahead: with `offset = clockOffset(now, clientNow)`, `msLeft(endsAt, offset, clientNow)` equals `endsAt - now`; 10 s later on the client it is 10 s less.
  - `seatPositions(8)`: seat 1 `(0,-1)`, seat 3 `(1,0)`, seat 5 `(0,1)`, seat 7 `(-1,0)` (to 6 decimals); `seatPositions(15)` has 15 different points; `seatPositions(5)[0]` is `(0,-1)`.
  - `shortName('Bartholomew', 8) === 'Barthol…'`; a short name is unchanged.
  - `withNotes`: a 100-character line is cut to 60 and a 3000-character free box to 2000; with 5 games stored, saving a 6th drops the oldest `savedAt`; saving an existing game replaces only that game.
- [ ] **Step 2: Run** `npx vitest run --configLoader runner src/lib/client src/components/table`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: countdown, table layout and notes storage helpers`.

### Task 5: The table screen for a TV

**Files:**
- Create: `e2e/table.spec.ts`, `src/app/api/rooms/[roomCode]/table/route.ts`, `src/components/table/TableCircle.tsx`, `src/components/table/useCountdown.ts`, `src/app/table/page.tsx`, `src/app/table/TableCodeForm.tsx`, `src/app/table/[roomCode]/page.tsx`, `src/app/table/[roomCode]/TableScreen.tsx`
- Modify: `src/app/st/[gameId]/StGame.tsx` (a "Table screen" card beside `DeviceLink`), `src/app/globals.css` (only if a class is needed for the table)

**Interfaces — Consumes:** `tableByRoomCode`, `TableView` (Task 1); `seatPositions`, `shortName`, `clockOffset`, `msLeft`, `formatLeft` (Task 4); `Sky`, `phaseKind`, `phaseLabel`, `useDoorbell`, `api`.
**Produces:**
- `GET /api/rooms/[roomCode]/table` → `TableView & { channelKey: string }`, or NOT_FOUND "No game with that room code".
- `useCountdown(timer: { endsAt: string } | null, serverNow: string): string | null`: null without a timer, otherwise `formatLeft(...)`, updated twice a second.
- `TableCircle({ seats, shape, pill, centre }: { seats: TableSeat[]; shape: 'wide' | 'tall'; pill: boolean; centre?: ReactNode })`: an SVG drawn as in the mockup. Each seat group carries `data-seat={seatNumber}`, `data-dead="true|false"` and `data-ghost="ready|used|none"` (`none` for the living). It also renders a visually hidden list: "Seat 3, Cara, dead, ghost vote ready".
- `/table` asks for a room code and goes to `/table/CODE`; `/table/[roomCode]` shows the table.

The screen: the existing `Sky` (`kind` from the phase; night before the game and after it) and `document.body.dataset.phase`, as `PlayerPhone` does. Poll every 4000 ms, refetch on doorbell and on becoming visible. Centre: lobby or setup → the room code large and "Join at {host}/join"; in progress → the phase label and, by day, the countdown on a dark backing; ended → "Good wins" / "Evil wins". `pill` is true by day. An unknown code shows "No game with that room code" and a link to `/table`. The Storyteller's card reads "Table screen", shows `{origin}/table/{roomCode}` and the line "For a TV or shared screen. Shows no characters."

- [ ] **Step 1: Write the failing browser test** `e2e/table.spec.ts`: one test, "the table, the timer and notes", with a 5-player practice game set up through the API as `scripts/smoke.ts` does (group, game, five joins, draw, setup, start, each phone reveals its role). Keep `stCtx.request`, one phone page per player, the Storyteller's page and a `tablePage` at `/table/<roomCode>`. In this task it checks:
  - before the start, `tablePage` shows the room code and the five names;
  - after the start: 5 seats, all `data-dead="false"`, and "Night 1";
  - no character name of the script appears in `tablePage`'s text (reuse the idea of `showsNoCharacter` from `e2e/full-game.spec.ts`);
  - night 1 has no kill: Dusk, each phone answers its prompt, Dawn, each phone reads its card → "Day 1", all alive;
  - night 2: Dusk, each phone answers (the Imp picks a victim), the Storyteller confirms the kill through `POST st/kill`: the victim is still `data-dead="false"`; after `POST st/dawn`: `data-dead="true"`, `data-ghost="ready"`, and "Day 2";
  - `POST st/ghost-vote { used: true }` → `data-ghost="used"`;
  - the Storyteller's page shows the table link.
- [ ] **Step 2: Run** `npx playwright test e2e/table.spec.ts`. Expected: FAIL (the table page is a 404).
- [ ] **Step 3: Implement** the route, the hook, `TableCircle`, the two pages and the Storyteller's card.
- [ ] **Step 4: Run** `npx playwright test e2e/table.spec.ts`, `npx tsc --noEmit` and `npm run lint`. Expected: PASS, no errors.
- [ ] **Step 5: Look at it.** Start the dev server, open a game's table page at 1280×720 and at 390×844, by night and by day, and compare with the mockup. Fix what differs.
- [ ] **Step 6: Commit** `feat: a table screen for a TV`.

### Task 6: The phone: timer, table and notes

**Files:**
- Create: `src/components/phone/TableSheet.tsx`, `src/components/phone/NotesSheet.tsx`
- Modify: `src/server/phone.ts`, `src/server/phone.test.ts`, `src/components/phone/SharedScreen.tsx`, `src/app/play/[gameId]/PlayerPhone.tsx`, `e2e/table.spec.ts`

**Interfaces — Consumes:** `tableView`, `TableView`, `TableCircle`, `useCountdown`, `loadNotes`, `saveNotes`, `NOTE_MAX`, `FREE_MAX`.
**Produces:**
- `PhoneView` screens `reveal_ready`, `prompt_ready` and `waiting` gain `table: TableView` and `seatNumber: number`.
- `SharedScreen` gains `timer?: string | null`, `onTable?: () => void`, `onNotes?: () => void`.
- `TableSheet({ table, timer, onBack })`, `NotesSheet({ gameId, table, mySeatNumber, onBack })`.

Rules: the timer text sits under the name on a dark pill whenever `timer` is not null (all three screens). The "Table" and "Notes" chips show only on `waiting`, in the bottom area where the empty block is now, in the grimoire's chip style. `PlayerPhone` keeps `sheet: 'table' | 'notes' | null`; it is set to null whenever the screen is not `waiting`, or a card or prompt is open. `NotesSheet` saves on every change (not on Back). The player's own row says "(you)" and has no field. Dead names are `#d4453a`. Both sheets sit on the same sky, with a "Back" chip; Notes ends with "Only on this phone. Nobody else sees it."

- [ ] **Step 1: Write the failing server tests** in `phone.test.ts`: on `waiting`, `reveal_ready` and `prompt_ready` the view has `table` equal to `tableView(db, gameId)` apart from `now`; two different seats get equal `table.seats`; `lobby` and `ended` have no `table`; `seatNumber` is the seat's own.
- [ ] **Step 2: Extend `e2e/table.spec.ts`** (on day 2, after Task 5's checks; the timer is started through `POST st/timer`):
  - `{ action: 'start', minutes: 5 }` → every phone and `tablePage` show a time matching `/^(5:00|4:5\d)$/`; `{ action: 'end' }` → "Time's up" on all; `{ action: 'clear' }` → gone.
  - a phone taps "Table": 5 seats, the victim `data-dead="true"`; "Back" returns.
  - a phone taps "Notes", types a line for seat 2 and free text, reloads the page, opens Notes: both are still there. Another phone's Notes are empty.
  - Review Focus 5: a phone has Notes open and has typed a line; the Storyteller taps Dusk (`POST st/dusk`): that phone shows "Tap to reveal" with no Table or Notes chips; after it answers and waits again, Notes still has the line.
  - no request body sent by any phone during the test contains the typed note text.
- [ ] **Step 3: Run** `npx vitest run --configLoader runner src/server/phone.test.ts` and `npx playwright test e2e/table.spec.ts`. Expected: FAIL (no `table`; no timer or chips).
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** both again, plus `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 6: Look at it** at 390×844 by day and by night, against the mockup's three phones.
- [ ] **Step 7: Commit** `feat: the timer, the table and private notes on the phone`.

### Task 7: The Storyteller's controls

**Files:**
- Create: `src/app/st/[gameId]/DayTimer.tsx`, `src/app/st/[gameId]/scarlet.ts` (the `swFor` logic moved out of `DayPanel.tsx`, not copied)
- Modify: `src/app/st/[gameId]/DayPanel.tsx`, `src/app/st/[gameId]/StGame.tsx`, `e2e/table.spec.ts`

**Interfaces — Consumes:** `POST st/timer`, `StView.game.timer`/`now`, `useCountdown`, `StSeat.undoableDeathId`, `POST st/death { seatId, scarletWomanTakesOver, demonKill }`, `POST st/death-undo { deathId }`.

Rules:
- `DayTimer` is the first thing in the day panel. Not set: a minutes stepper (1 to 60, starts at 5, last value kept under the storage key `cc_timer_minutes`) and "Start". Running: the time left, "−1 min", "+1 min", "End now". Finished: "Time's up", "Start again", "Hide" (`clear`).
- Grimoire list: a living seat gets a "Mark dead" chip in any phase. By day it opens a small chooser inside the seat's card: "How did they die?", "The Demon, last night" (`demonKill: true`), "Another way", "Cancel", plus the Scarlet Woman checkbox when `swFor` gives a seat (as `OtherDeath` shows it). By night it asks to confirm with `useConfirm` and sends `demonKill: false`.
- A seat with `undoableDeathId` gets an "Undo death" chip.
- `CAUSE` in `DayPanel.tsx` gains `demon_kill: 'killed by the Demon (marked late)'`.

- [ ] **Step 1: Extend `e2e/table.spec.ts`**, driving the Storyteller's page:
  - set 3 minutes and press "Start": a phone shows `/^(3:00|2:5\d)$/`; "+1 min" → `/^(4:00|3:5\d)$/`; "−1 min" twice → `/^(2:00|1:5\d)$/`; "End now" → "Time's up" on the phone and `tablePage`; "Hide" → gone.
  - "Mark dead" on a living player, "The Demon, last night": `tablePage` shows that seat `data-dead="true"`; the day panel's "Deaths today" lists it as "killed by the Demon (marked late)"; "Undo death" → `data-dead="false"`.
  - `tablePage` still shows no character name.
- [ ] **Step 2: Run** `npx playwright test e2e/table.spec.ts`. Expected: FAIL (no "Start" button).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it again, plus `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the Storyteller's timer box and "Mark dead" on the grimoire`.

### Task 8: Games for 3 or 4 players

**Files:**
- Create: `supabase/migrations/20261207000002_small_games.sql`
- Modify: `src/lib/rules/setup.ts`, `src/lib/rules/validateSetup.ts`, `src/server/games.ts`, `src/app/st/StHome.tsx`
- Test: `src/lib/rules/setup.test.ts`, `src/lib/rules/validateSetup.test.ts`, `src/lib/rules/draw.test.ts`, `src/server/games.test.ts`, `src/server/table.test.ts`

**Interfaces — Produces:**
- Migration: replace the `games.player_count` check (`between 5 and 15`, in `20261201000001_schema.sql`) with `between 3 and 15`.
- `MIN_PLAYERS = 3`, `MAX_PLAYERS = 15`, `OFFICIAL_MIN_PLAYERS = 5` exported from `src/lib/rules/setup.ts`; `games.ts` and `StHome.tsx` use them.
- `distributionFor(3)` → `{ townsfolk: 2, outsider: 0, minion: 0, demon: 1 }`; `distributionFor(4)` → `{ townsfolk: 3, outsider: 0, minion: 0, demon: 1 }`. Its error text becomes "Player count must be a whole number from 3 to 15, got N".
- `createGame`: refuses under 3 and over 15 with "Player count must be 3 to 15"; a game under `OFFICIAL_MIN_PLAYERS` is saved with `is_practice = true` whatever was asked.

Rules: for 3 or 4 players `validateSetup` checks team counts only as "exactly one Demon" (error: "A game needs exactly 1 Demon"); every other check stays. From 5 up nothing changes. `saveSetup` already stores the team counts; make sure they are the counts actually assigned, not the table's. On the new-game screen the stepper stops at 3; under 5 the practice box is ticked and disabled, with the line "Under 5 players isn't an official game size, so it's saved as practice."

- [ ] **Step 1: Write the failing tests:**
  - `distributionFor(3)` and `(4)` as above; `distributionFor(2)` and `(16)` throw with "3 to 15".
  - `validateSetup` for 3: Chef + Empath + Imp → no errors; Chef + Poisoner + Imp → no errors; Chef + Empath + Monk → "A game needs exactly 1 Demon"; Chef + Chef + Imp → "Chef is assigned twice". For 5, a setup with the wrong team counts still gives the "Expected 3 Townsfolk…" error.
  - `drawBag('trouble-brewing', 3, rng)` gives 3 different characters with exactly one Demon and no Minion; for 4, four with one Demon.
  - `createGame` with 3 succeeds and the row has `is_practice = true` even when `isPractice: false` was passed; with 5 and `isPractice: false` it stays false; 2 and 16 → BAD_REQUEST "Player count must be 3 to 15".
  - a 3-player game runs: `startedGame(db, ['chef', 'empath', 'imp'])`, `openNight`, `dawn`, `openNight` all succeed, and `tableView` has 3 seats.
- [ ] **Step 2: Run** `npx vitest run --configLoader runner src/lib/rules src/server/games.test.ts src/server/table.test.ts`. Expected: FAIL (range errors; the database check refuses 3).
- [ ] **Step 3: Implement** the migration, the constants, the two table rows, the validation rule, `createGame` and the new-game screen.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Look at it:** on the new-game screen, step down to 3: the practice box locks on and the line shows; back at 5 it unlocks.
- [ ] **Step 6: Commit** `feat: games for 3 or 4 players, saved as practice`.

### Task 9: Smoke check, README and the full run

**Files:** Modify `scripts/smoke.ts`, `README.md`

- [ ] **Step 1:** In `scripts/smoke.ts`, after the game starts: `GET /api/rooms/<code>/table` is 200, has 5 seats, and its text contains none of the drawn character ids; `POST st/timer { action: 'start', minutes: 1 }` by night is 409. After the first dawn: start is 200 and the table's `timer.endsAt` is set; `clear` is 200.
- [ ] **Step 2:** `README.md`: add "The table screen", "The day timer" and "Notes" to "What works today"; add `/table/<room code>` to the pages line; note "Mark dead" in the day log bullet; change "5 to 15 players" to "3 to 15" in both places, saying that 3 and 4 are practice sizes; update the test count in "Testing" to the number `npm test` prints.
- [ ] **Step 3: Run everything:** `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run e2e`, then `npx tsx scripts/smoke.ts` against a local dev server. Expected: all pass, `SMOKE PASSED`.
- [ ] **Step 4: Commit** `docs: README and smoke test cover the table, timer and notes`.

**Going live (the user's steps, after review):** push the migrations first (`npx supabase db push --remote`; the two new columns and the wider player-count check are safe for the code that is live), then push the code so Vercel deploys it, then `npx tsx scripts/smoke.ts https://clocktower-companion.vercel.app`.
