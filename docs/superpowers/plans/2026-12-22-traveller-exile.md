# Traveller Exile, List and Help Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a group exile Travellers in the app, let the Storyteller pick official Travellers, and let every player read what they do.

**Architecture:** Exiles live in their own two tables and their own server file, `src/server/exile.ts`, beside nominations rather than inside them. The Traveller list is static data in `src/data/characters/travellers.json`. The help pop-up is one shared phone component that reads the public table view.

**Tech Stack:** Next.js 16, React 19, Tailwind 4, Postgres (Supabase), Vitest with PGlite, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-traveller-exile-design.md`

## Global Constraints

- An exile passes with support from at least half of all seated players, alive or dead, Travellers included: `Math.ceil(playerCount / 2)`.
- Player count and number needed are fixed when the exile is called.
- One exile per Traveller per day. Only a living, seated Traveller can be exiled.
- Never read or change `ghost_vote_used`, `nominations` or `votes` for an exile.
- A Traveller's alignment never appears in the table view, the exile view or the help pop-up.
- Ability text is our own wording, copied exactly from the spec's table. Never official text.
- User-facing spelling is "Traveller", as in the current app.
- No sound or vibration on phones.
- The migration only adds things. Never run it against the live database; the user does that.
- Read the matching guide in `node_modules/next/dist/docs/` before writing route or page code (AGENTS.md).
- Never use `npm run dev`: it uses the real database. Use the in-memory preview.
- Commit, push, merge or deploy only when the user says so.
- Before Task 1: `git fetch origin`, and bring in `origin/main` if it has moved.

## Review Focus

1. The game ends, or the Traveller is removed, during an open exile: every screen carries on and the exile is saved as `cancelled`. (Task 3)
2. Two players call an exile on the same Traveller at once: one exile, and the second caller gets a clear message. (Task 3)
3. The Storyteller undoes an exile's death from the deaths list: the exile goes too, so it can be called again. (Task 2)
4. A phone is reading the help pop-up when its private prompt arrives: the pop-up closes and "Tap to reveal" shows. (Task 6)
5. A Traveller added before this update, or a Custom one with no note: list, exile and pop-up still work. (Tasks 1, 6)

---

### Task 1: Migration and the Traveller list

**Files:**
- Create: `supabase/migrations/20261223000001_traveller_exile.sql`, `src/data/characters/travellers.json`, `src/lib/characters/travellers.ts`, `src/lib/characters/travellers.test.ts`
- Modify: `src/server/travellers.ts`, `src/server/travellers.test.ts`, `src/app/api/games/[gameId]/st/travellers/route.ts`, `src/lib/characters/abilities/types.ts` (add `'exile'` to `DeathCause`)

**Interfaces:**
- Produces:
  - `type TravellerType = { id: string; name: string; scriptId: string; ability: string }`
  - `travellersFor(scriptId: string): TravellerType[]`: that script's five first, then the rest
  - `travellerType(id: string): TravellerType | null`
  - `addTraveller(db, gameId, input)` accepts `travellerType?: string | null`

- [ ] **Step 1: Write the failing list tests**

```ts
it('lists all 15 official Travellers, five per script, the current script first', () => {
  const list = travellersFor('bad-moon-rising');
  expect(list).toHaveLength(15);
  expect(new Set(list.map(t => t.id)).size).toBe(15);
  expect(list.slice(0, 5).map(t => t.name).sort()).toEqual(['Apprentice', 'Bishop', 'Judge', 'Matron', 'Voudon']);
  for (const s of ['trouble-brewing', 'bad-moon-rising', 'sects-and-violets']) expect(list.filter(t => t.scriptId === s)).toHaveLength(5);
  expect(list.every(t => t.ability.length > 0)).toBe(true);
});
it('returns null for an unknown Traveller', () => expect(travellerType('wayfarer')).toBeNull());
```

- [ ] **Step 2:** Run `npx vitest run --configLoader runner src/lib/characters/travellers.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Write the JSON (ids are lowercase names without spaces, e.g. `bonecollector`) and `travellers.ts`. Check each ability line against its page on the official wiki, and report any that disagree instead of quietly rewording.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5: Write the migration**

```sql
alter type death_cause add value if not exists 'exile';

alter table seats
  add column traveller_type text,
  add constraint traveller_type_only_for_travellers check (is_traveller or traveller_type is null);

create table exiles (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games(id) on delete cascade,
  phase text not null,
  traveller_id uuid not null references players(id),
  called_by_id uuid references players(id),
  support_count int not null default 0 check (support_count >= 0),
  player_count int not null check (player_count > 0),
  needed int not null check (needed > 0),
  outcome text check (outcome in ('passed', 'passed_survived', 'failed', 'cancelled')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (game_id, phase, traveller_id),
  check ((outcome is null) = (closed_at is null))
);
create unique index one_open_exile_per_game on exiles (game_id) where outcome is null;

create table exile_supports (
  exile_id uuid not null references exiles(id) on delete cascade,
  player_id uuid not null references players(id),
  supported boolean not null,
  answered_at timestamptz not null default now(),
  primary key (exile_id, player_id)
);
```

Match how the newest migrations that create tables handle row-level security, foreign keys and `on delete`.

- [ ] **Step 6: Write the failing server tests** in `travellers.test.ts`: an official pick saves `traveller_type`, `traveller_role` and `traveller_ability` from the list, ignoring any typed name; a type already seated is refused with `BAD_REQUEST`; an unknown type is refused; Custom (no type) works as before with `traveller_type` null.
- [ ] **Step 7:** Run them. Expected: FAIL. Implement in `addTraveller` and the route. Run again. Expected: PASS, with the existing Traveller tests unchanged.

### Task 2: Recording an exile, and undo

**Files:**
- Create: `src/lib/rules/exile.ts`, `src/lib/rules/exile.test.ts`, `src/server/exile.ts`, `src/server/exile.test.ts`, `src/app/api/games/[gameId]/st/exile/route.ts`
- Modify: `src/server/day.ts` (export `killSeat`, `revertDeath`; add `'exile'` to `UNDOABLE_DEATH_SQL`; `undoDeath` removes the exile row; `DayView.exiles`), `src/app/st/[gameId]/types.ts`

**Interfaces:**
- Produces:
  - `exileNeeded(playerCount: number): number`
  - `recordExile(db, gameId, input: { travellerSeatId: string; calledBySeatId: string | null; supportCount: number; survives: boolean }): Promise<Rings & { exileId: string }>` (in-person games)
  - `undoExile(db, gameId, exileId: string): Promise<Rings>`
  - `ExileView = { id: string; travellerSeatId: string; calledBySeatId: string | null; supportCount: number; playerCount: number; needed: number; outcome: 'passed' | 'passed_survived' | 'failed' | 'cancelled' | null; answeredSeatIds: string[]; supportSeatIds: string[] }`
  - `DayView.exiles: ExileView[]`
  - Route `POST /st/exile` with `{ action: 'record' | 'undo', … }`

- [ ] **Step 1:** Failing rule test: `[[5, 3], [6, 3], [8, 4], [9, 5], [16, 8]]` for `exileNeeded`. Run, see it fail, implement, see it pass.
- [ ] **Step 2: Write the failing server tests**, each using `startedGame` plus `addTraveller`:
  - passes at exactly the number needed: Traveller dead, `deaths.cause` is `exile`, `seats.death_cause` is `exile`
  - one short: `failed`, Traveller alive
  - `survives: true`: `passed_survived`, alive, no death row; `survives` on a failed exile is refused
  - dead players count toward the total, and no `ghost_vote_used` changes
  - a second exile of the same Traveller that day is refused; the next day it is allowed
  - refused: a regular player, a dead Traveller, a departed Traveller, night time, a count above the player count, an online game
  - `executionDone` stays false, the block and nomination counts don't move, and `winSuggestion` is unchanged
  - `undoExile` and `undoDeath` on the exile's death each remove both rows, revive the Traveller, and allow a new call
  - neither undo works once night has begun
- [ ] **Step 3:** Run `npx vitest run --configLoader runner src/server/exile.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement, taking `lockDay` first in every write, logging `exile` and `exile_undone` events, and ringing `everyone`.
- [ ] **Step 5:** Run it with `day.test.ts` and `travellers.test.ts`. Expected: PASS.

### Task 3: Online exiles

**Files:**
- Create: `src/app/api/games/[gameId]/exile/route.ts`
- Modify: `src/server/exile.ts`, `src/server/exile.test.ts`, `src/app/api/games/[gameId]/st/exile/route.ts`, `src/server/phoneVote.ts` (`startVote`), `src/server/night.ts` (night start), `src/server/endGame.ts` (`endGame`), `src/server/playingSeats.ts` (`removePlayingSeat`), `src/server/day.ts` (`markDeath`), `src/server/table.ts` and `src/server/table.test.ts`

**Interfaces:**
- Consumes: `exileNeeded`, `ExileView` from Task 2.
- Produces:
  - `callExile(db, gameId, travellerSeatId: string, by: { seatId: string } | 'st'): Promise<Rings>`
  - `answerExile(db, seat: SeatRow, supported: boolean): Promise<Rings>`
  - `closeExile(db, gameId, survives: boolean): Promise<Rings>`
  - `cancelOpenExile(tx, gameId, opts?: { travellerPlayerId?: string }): Promise<void>`
  - Player route `POST /exile` with `{ action: 'call', travellerSeatNumber } | { action: 'answer', supported }`; Storyteller route adds actions `call` and `close`
  - `OnlineTable.exile: { travellerSeatNumber: number; calledBySeatNumber: number | null; needed: number; playerCount: number; supportSeatNumbers: number[]; answeredSeatNumbers: number[] } | null`
  - `OnlineTable.exiledTodaySeatNumbers: number[]`: Travellers already called today

- [ ] **Step 1: Write the failing tests**:
  - a living player and a dead player can each call one, without using their nomination
  - everyone, the Traveller included, can answer and change their answer; the last one counts
  - closing counts only supporters, and no answer counts as not supporting
  - two calls at once through `Promise.all`: one succeeds, the other gets `INVALID_STATE`
  - refused: calling during a phone vote; `startVote` during an open exile; calling in an in-person game
  - starting the night during an open exile is refused with `Close the exile first`
  - `endGame` during an open exile succeeds, saves `cancelled`, and `tableView`, `stView` and the phone view all still load
  - removing the Traveller, or marking them dead another way, saves `cancelled`
  - removing another player drops their support and leaves `needed` unchanged
  - the table view never contains the Traveller's alignment
- [ ] **Step 2:** Run `exile.test.ts` and `table.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Turn a breach of the open-exile index into `INVALID_STATE` "Another exile is still going".
- [ ] **Step 4:** Run those two with `phoneVote.test.ts`, `endGame.test.ts`, `night.test.ts` and `playingSeats.test.ts`. Expected: PASS.

### Task 4: Storyteller screens

**Files:**
- Create: `src/app/st/[gameId]/ExileBox.tsx`, `src/app/st/[gameId]/ExileBox.test.ts`
- Modify: `src/app/st/[gameId]/DayPanel.tsx`, `src/app/st/[gameId]/PlayingPlayers.tsx`

**Interfaces:**
- Consumes: `DayView.exiles`, `travellersFor`, the `/st/exile` route.
- Produces: `exileSaveLabel(count: number, needed: number): 'Save: exiled' | 'Save: not exiled'`

- [ ] **Step 1:** Failing test for `exileSaveLabel` at one below, equal to and one above the number needed. Run, implement, run.
- [ ] **Step 2:** Build `ExileBox`. It renders only while a living Traveller is seated or an exile happened today.
  - In person: Traveller, optional "Called by", a count with − and +, "N needed of M", the save button, and "An ability keeps them alive" only when the count passes.
  - Online: "Call exile"; while one is open, supporters, "N of M answered", the same checkbox and "Close exile".
  - Today's exiles with their result and **Undo**.
- [ ] **Step 3:** In `PlayingPlayers`, put a "Traveller" select first: this script's five, the other ten, then Custom. Official picks show the ability as text and hide the name and note fields. Seated types are disabled. Default to Custom so the existing browser tests still pass.
- [ ] **Step 4:** Add the cause label `exile: 'exiled'`.
- [ ] **Step 5:** Run `npx tsc --noEmit` and `npm run lint`. Expected: clean.

### Task 5: Phone screens for an online exile

**Files:**
- Modify: `src/components/phone/OnlineDay.tsx` (add `ExileSheet`; add `onCallExile` to `NominationsSheet`), `src/app/play/[gameId]/PlayerPhone.tsx`

**Interfaces:**
- Consumes: `OnlineTable.exile`, `OnlineTable.exiledTodaySeatNumbers`, the player `/exile` route.
- Produces: `ExileSheet({ table, exile, mySeatNumber, busy, onAnswer, onHelp })`

- [ ] **Step 1:** Build `ExileSheet` on the spec's sketch: the question, who called it, "N support · N needed of N", supporters' names, and two buttons that show which answer is saved. Keep both enabled so an answer can change.
- [ ] **Step 2:** In `PlayerPhone`, show it when waiting and `online.exile` is set, after the nomination vote check.
- [ ] **Step 3:** In `NominationsSheet`, add "Call an exile", listing living Travellers not in `exiledTodaySeatNumbers`. Offer it to dead players too, and to players who have already nominated.
- [ ] **Step 4:** Check on the in-memory preview at 375 px wide, in day colours. Expected: readable, both buttons visible without scrolling at 15 players plus one Traveller.

### Task 6: The Traveller help pop-up

**Files:**
- Create: `src/components/phone/TravellerHelp.tsx`, `src/lib/client/travellersSeen.ts`, `src/lib/client/travellersSeen.test.ts`
- Modify: `src/components/phone/SharedScreen.tsx`, `src/components/phone/TableSheet.tsx`, `src/components/phone/OnlineDay.tsx`, `src/app/play/[gameId]/PlayerPhone.tsx`

**Interfaces:**
- Consumes: `TableView.seats[].travellerRole` and `travellerAbility`, `exileNeeded`.
- Produces:
  - `hasNewTraveller(gameId: string, seatNumbers: number[]): boolean` and `markTravellersSeen(gameId: string, seatNumbers: number[]): void`, saved in `localStorage`
  - `TravellerHelp({ open, seats, onClose })`, a native `<dialog>` like `RoleGuessPicker`'s
  - `SharedScreen` props `onTravellers?: () => void` and `travellersAlert?: boolean`

- [ ] **Step 1:** Failing tests for `travellersSeen`: new until marked seen; another game is separate; a second Traveller is new again; `localStorage` throwing counts as not new and never crashes. Run, implement, run.
- [ ] **Step 2:** Build the pop-up with the spec's exact wording. The live number is `exileNeeded(seats.length)` of `seats.length`. A Traveller without a note shows "Ask the Storyteller what they do." Close with the × button, the Escape key or a tap outside.
- [ ] **Step 3:** Add the **Travellers** chip after Characters, only while waiting and while a Traveller is seated. Lit up, it matches the Chat chip's look and its label reads "Travellers, someone new".
- [ ] **Step 4:** Add a 44 px **?** button, labelled "How Travellers and exile work", to `ExileSheet` and the phone's Table view. Don't add it to `TableCircle`, which the TV also uses.
- [ ] **Step 5:** Render the pop-up only while the phone is waiting, so an arriving prompt closes it.
- [ ] **Step 6:** Check on the preview: day and night colours, six chips on a 320 px screen, and the longest ability (Barista).

### Task 7: Export, documents and full check

**Files:**
- Create: `e2e/exile.spec.ts`
- Modify: `src/server/export.ts`, `src/server/export.test.ts`, `docs/data-dictionary.md`, `README.md`, `GLOSSARY.md`

- [ ] **Step 1:** Failing export test: `exiles.csv` and `exile_supports.csv` hold an ended game's rows and leave out a running game's. Add both to `TABLES`. Expected: PASS after.
- [ ] **Step 2:** Describe both tables, `traveller_type` and the `exile` cause in the data dictionary. Add "exile" and "Traveller" to the glossary.
- [ ] **Step 3: Browser tests** in `e2e/exile.spec.ts`:
  - in person: pick the Bureaucrat; a phone's Travellers button lights up; its pop-up shows the ability and the number needed; record a passing exile; the phone and table show the death; undo brings them back
  - online: a dead player calls it; phones answer; one changes their answer; the Storyteller closes it
  - a phone with the pop-up open gets its night prompt and shows "Tap to reveal"
- [ ] **Step 4: Full check:** `npm test`, `npm run test:pg`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npm run e2e`. Expected: all pass, and the recorded Trouble Brewing games in `src/test/golden` are unchanged.
- [ ] **Step 5:** One review of the whole branch against the spec and the Review Focus list. Fix anything serious, then report to the user. Going live is their call: migration first, then the code.
