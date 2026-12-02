# Plan 2: Groups, joining, lobby, roles and the role reveal

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Storyteller can create a group and a game. Players join on their phones with the room code and their name. The ST arranges seats, draws or assigns roles, and starts the game. Every phone then shows the same "Tap to reveal" card, and each player sees their own role once. All screens use the themed UI.

**Architecture:** Server-only services in `src/server/` take a `Db` handle and do all reads and writes inside transactions, logging to `events` in the same transaction. Next.js route handlers in `src/app/api/` are thin: they parse input, identify the caller from an httpOnly cookie, call one service and return a response shaped for that caller. Pages are client components that call those routes. Tests run the services against PGlite (in-memory Postgres) with the real migrations applied.

**Tech Stack:** Next.js 16 (App Router; `cacheComponents` on), TypeScript, Tailwind v4, `pg` (production DB driver), `@electric-sql/pglite` (tests and local dev without a database), `@dnd-kit/core` + `@dnd-kit/sortable` (touch drag for seating), Vitest.

**Spec:** [design](../specs/2026-12-01-clocktower-companion-design.md), built on [original spec](../../original-spec.md). Read §5–§8, §10–§11 and §13a.

## Design amendment made by this plan (ruling, recorded in the design doc too)

The server talks to Postgres directly with `pg`, using `DATABASE_URL` (Supabase's transaction-pooler connection string), instead of supabase-js over the Data API.

- **Why:** design §11 requires each change and its event to be written in one transaction, and the Data API can't do multi-statement transactions without per-action SQL functions. The same SQL also runs on PGlite in tests and in local dev.
- **Unchanged:** phones still never touch the database, every table still has RLS on with no policies, and the anon key still has no access. Supabase Realtime (Plan 3) still uses the Supabase URL and service key.

## Global Constraints

- Everything in Plan 1's Global Constraints still applies.
- Every API response carries `Cache-Control: no-store`.
- No response sent to a player ever includes any character, alignment or info field, except `POST /api/games/[gameId]/reveal`. That route returns a card once, then never again.
- Cookies:
  - `cc_seat_<gameId>`: raw seat token.
  - `cc_st_<gameId>`: raw ST code.
  - `cc_admin_<groupId>`: raw admin code.
  - All are httpOnly, `sameSite: 'lax'`, `secure` in production, path `/`, max-age 30 days.
  - The server stores only SHA-256 hex hashes of these tokens.
- Name rules: trim, collapse inner whitespace, 1 to 24 characters. `name_key` is the lowercase of that. Names are unique per group by `name_key`.
- Room code: 4 letters from `ABCDEFGHJKMNPQRSTUVWXYZ`. Group code: 6 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`. Codes are case-insensitive on input.
- The phone's `localStorage` holds only `cc_identity = {"groupId","playerId","displayName"}`. Every access is wrapped in try/catch.
- Shared phone screens (`Waiting`, `Tap to reveal`) use one component with fixed copy: `Waiting for the Storyteller…` and `Tap to reveal`.
- The role card shows for 10 seconds or until "Got it", then is cleared from component state.
- Theme (design §13a):
  - Colour tokens in `globals.css`: `--ink #0d0a0b`, `--night #17121a`, `--blood #8b1a1a`, `--ember #c2410c`, `--gold #c9a227`, `--parchment #efe6d2`, `--mist #a89f91`.
  - Headings use Cinzel; body text uses EB Garamond (`next/font/google`).
  - Tap targets are at least 48px high.
  - All art is original. No official logos or token art.
- The app has a single dark theme. It's a night game, and the dark look is the theme. The page `<body>` sets an explicit background.

## Review Focus

1. **A second phone joins as a name already seated in this game** → `ALREADY_SEATED`, unless the ST released that seat, in which case it reclaims the seat with a new token and the old token stops working (Task 4).
2. **A player calls reveal twice, or two reveal requests race** → exactly one returns the card (Task 6).
3. **A setup with wrong counts, a duplicate character, a Drunk shown as a non-Townsfolk or as a Townsfolk in play, or bluffs that are in play or evil** → `INVALID_SETUP` with a reason list, and nothing is saved (Task 5).
4. **A new name that matches an existing one in different case or spacing ("mike  r")** → `NAME_TAKEN` (Task 3).
5. **Joining a game that has left the lobby, or a full game** → `GAME_NOT_IN_LOBBY` / `GAME_FULL` (Task 4).

---

### Task 1: Database access layer and test database

**Files:** Create `src/server/db.ts`, `src/server/testDb.ts`, `src/server/db.test.ts`. Modify `next.config.ts` (`serverExternalPackages: ['@electric-sql/pglite', 'pg']`), `.env.example` (add `DATABASE_URL=`), `package.json` (deps `pg`, `@electric-sql/pglite`; dev dep `@types/pg`).

**Interfaces (produces):**
```ts
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>; // nested calls on a tx reuse it
}
export function getDb(): Promise<Db>; // DATABASE_URL → pg Pool; otherwise (non-production only) a PGlite singleton on globalThis with migrations applied; production without DATABASE_URL throws
export async function createTestDb(): Promise<Db>; // fresh PGlite, roles anon/authenticated/service_role created, all supabase/migrations/*.sql applied in filename order
```
- [ ] Test `db.test.ts`:
  - `createTestDb` gives 22 characters.
  - A transaction that throws rolls back: insert a group, throw, and the group count is 0.
  - A nested `transaction` call inside a tx doesn't open a second transaction: an insert in the inner call is rolled back when the outer call throws.
- [ ] Run it and see it fail, implement, see it pass, commit `feat: db layer with PGlite test database`.

### Task 2: Codes, names, errors, events

**Files:** Create `src/server/codes.ts`, `src/server/errors.ts`, `src/server/events.ts`, with tests `codes.test.ts` and `events.test.ts`.

**Interfaces:**
```ts
// codes.ts
export function newRoomCode(rng?: () => number): string;   // 4 chars, ROOM alphabet
export function newGroupCode(rng?: () => number): string;  // 6 chars, GROUP alphabet
export function newSecret(): string;                        // 32 random bytes, base64url
export function hashSecret(secret: string): string;         // sha256 hex
export function normalizeCode(input: string): string;       // trim + uppercase
export function cleanName(input: string): string;           // trim + collapse whitespace; throws AppError('INVALID_NAME') if empty or > 24
export function nameKey(input: string): string;             // cleanName(...).toLowerCase()
// errors.ts
export type ErrorCode = 'INVALID_NAME' | 'NAME_TAKEN' | 'NOT_FOUND' | 'FORBIDDEN' | 'GAME_NOT_IN_LOBBY'
  | 'GAME_FULL' | 'ALREADY_SEATED' | 'INVALID_SETUP' | 'INVALID_STATE' | 'BAD_REQUEST';
export class AppError extends Error { constructor(code: ErrorCode, message?: string, details?: string[]); code; details }
export function httpStatus(code: ErrorCode): number; // NOT_FOUND 404, FORBIDDEN 403, BAD_REQUEST/INVALID_NAME 400, others 409
// events.ts
export function logEvent(tx: Db, e: { gameId: string; phase: string | null; actor: 'st' | 'system' | `seat:${string}`; type: string; payload?: unknown }): Promise<void>;
```
- [ ] Tests:
  - Room codes match `/^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/` over 200 draws.
  - Group codes match `/^[A-HJKMNP-Z2-9]{6}$/`.
  - `newSecret()` is 43 characters and two calls differ.
  - `hashSecret('a')` equals `'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb'`.
  - `cleanName('  Mike   R. ')` returns `'Mike R.'`.
  - `nameKey('MIKE  r.')` returns `'mike r.'`.
  - `cleanName('')` and a 25-character name throw `INVALID_NAME`.
  - `logEvent` inserts a row that reads back with its actor, type and payload.
- [ ] Red, green, commit `feat: codes, names, errors, event log`.

### Task 3: Groups and players

**Files:** Create `src/server/groups.ts` and `src/server/players.ts`, with tests `groups.test.ts` and `players.test.ts`.

**Interfaces:**
```ts
export function createGroup(db: Db, name: string): Promise<{ groupId: string; groupCode: string; adminCode: string }>;
export function groupByCode(db: Db, code: string): Promise<{ id: string; name: string; groupCode: string } | null>;
export function isGroupAdmin(db: Db, groupId: string, adminCode: string | undefined): Promise<boolean>;
export interface PlayerSummary { id: string; displayName: string }
export function suggestPlayers(db: Db, groupId: string, query: string): Promise<PlayerSummary[]>; // name_key contains nameKey-ish lowercase query; '' → all; order by display_name; max 50
export function createPlayer(db: Db, groupId: string, displayName: string): Promise<PlayerSummary>; // NAME_TAKEN on duplicate name_key
export function getPlayer(db: Db, groupId: string, playerId: string): Promise<PlayerSummary>; // NOT_FOUND if not in that group
```
- [ ] Tests:
  - `createGroup` stores only a hash: the `admin_code_hash` column isn't equal to `adminCode`. `isGroupAdmin` returns true for the right code and false for a wrong one or `undefined`.
  - `groupByCode` accepts lowercase input.
  - `createPlayer('Mike R.')`, then `createPlayer('mike  r.')`, throws `NAME_TAKEN`.
  - The same name in another group is fine.
  - `suggestPlayers(g, 'mi')` returns Mike R. and not Anna.
  - `getPlayer` with another group's player throws `NOT_FOUND`.
- [ ] Red, green, commit `feat: groups and players`.

### Task 4: Games, joining, seats, ST access

**Files:** Create `src/server/games.ts` and `games.test.ts`.

**Interfaces:**
```ts
export type PlayerChoice = { playerId: string } | { newName: string };
export function createGame(db: Db, input: { groupId: string; scriptId: string; playerCount: number; storyteller: PlayerChoice; isPractice: boolean }):
  Promise<{ gameId: string; roomCode: string; stCode: string }>; // status 'lobby'; retries room code on collision
export function gameByRoomCode(db: Db, roomCode: string): Promise<{ id: string; groupId: string; status: string; playerCount: number } | null>; // active games only
export function joinGame(db: Db, input: { roomCode: string; player: PlayerChoice }):
  Promise<{ gameId: string; seatId: string; seatToken: string; player: PlayerSummary }>;
export function seatFromToken(db: Db, gameId: string, token: string | undefined): Promise<SeatRow | null>; // null if released or wrong
export function isStorytellerOf(db: Db, gameId: string, stCode: string | undefined): Promise<boolean>;
export function reorderSeats(db: Db, gameId: string, seatIdsInOrder: string[]): Promise<void>; // must be exactly the game's seats; numbers 1..n
export function releaseSeat(db: Db, gameId: string, seatId: string): Promise<void>;
export interface SeatRow { id: string; gameId: string; playerId: string; seatNumber: number; displayName: string; releasedAt: string | null;
  currentCharacterId: string | null; isAlive: boolean }
export function listSeats(db: Db, gameId: string): Promise<SeatRow[]>; // ordered by seat_number
```
Rules:
- Joining needs `status = 'lobby'` (otherwise `GAME_NOT_IN_LOBBY`).
- The seat count must stay at or below `player_count` (otherwise `GAME_FULL`).
- A new seat gets the next seat number.
- A player who already has a seat in this game:
  - if the seat was released, they reclaim it: `released_at = null`, a new token and a new `channel_key`. This is allowed in any game status.
  - otherwise `ALREADY_SEATED`.
- A `{ newName }` that matches an existing player's `name_key` throws `NAME_TAKEN`.
- Every change logs an event.

- [ ] Tests (one `it` per rule above, plus):
  - `seatFromToken` with the right token returns the seat; with a wrong or undefined token it returns null.
  - After `releaseSeat`, the old token returns null.
  - After reclaiming, the new token works.
  - `reorderSeats` with a reversed list swaps the numbers.
  - `reorderSeats` with a missing seat throws `BAD_REQUEST`.
  - `isStorytellerOf` is true for the right ST code and false for a wrong one.
- [ ] Red, green, commit `feat: games, joining and seats`.

### Task 5: Role draw, setup validation, starting the game

**Files:** Create `src/lib/rules/draw.ts` (+test), `src/lib/rules/validateSetup.ts` (+test), `src/server/setup.ts` (+test).

**Interfaces:**
```ts
// draw.ts (pure)
export function drawBag(scriptId: string, playerCount: number, rng: () => number): string[];
// Picks the Demon, then Minions; if the Baron is drawn, uses distributionFor(n, { baronInPlay: true }); then Outsiders, then Townsfolk. No duplicates. Returns shuffled ids.
// validateSetup.ts (pure)
export interface SetupInput { assignments: { seatId: string; characterId: string }[]; drunkShownCharacterId: string | null;
  bluffs: string[]; redHerringSeatId: string | null }
export function validateSetup(scriptId: string, playerCount: number, input: SetupInput): string[]; // [] = valid
// setup.ts
export function saveSetup(db: Db, gameId: string, input: SetupInput): Promise<void>; // INVALID_SETUP(details) or saves; game status lobby|setup → setup
export function startGame(db: Db, gameId: string): Promise<void>;
export function resendRole(db: Db, gameId: string, seatId: string): Promise<void>;
```
`validateSetup` reasons (exact strings, all that apply):
- `Every seat needs exactly one character`
- `<name> is assigned twice`
- `Expected <t> Townsfolk, <o> Outsiders, <m> Minions, <d> Demon` (using the Baron counts if the Baron is assigned)
- `The Drunk needs a shown Townsfolk`
- `The Drunk must be shown a Townsfolk that is not in play`
- `Pick 3 different Demon bluffs` (only when `playerCount >= 7`)
- `Demon bluffs must be good characters not in play`
- `The Fortune Teller needs a red herring` (when the Fortune Teller is in play)
- `The red herring must be a good player`

`saveSetup` sets, on each seat:
- `starting_character_id` and `current_character_id`
- alignment from `default_alignment`
- `drunk_shown_character_id` on the Drunk's seat

It upserts `game_setup` (bluffs, red herring player, `drunk_shown_character_id`, `baron_in_play`) and the team counts on `games`.

`startGame` requires status `setup` and every seat assigned. It then sets status `in_progress`, `started_at`, `current_phase = 'N1'`, and inserts `phases` N1 with the alive count. It also inserts one `info_given` row per seat: type `role`, phase N1, `shown_character_id` = the Drunk's shown character, otherwise the real one, `info_is_true` = `false` for the Drunk and `true` for everyone else, `released_at = now()`.

`resendRole` inserts a `role_reminder` the same way, phase = `current_phase`, released now.

- [ ] Tests:
  - **draw:**
    - Counts match `distributionFor` for every n from 5 to 15, across 50 seeded draws each.
    - The Baron adjustment applies whenever the Baron is drawn.
    - No duplicates.
    - The same seed gives the same result.
  - **validateSetup:** one `it` per reason string; a valid 7-player setup returns `[]`.
  - **setup:**
    - An invalid save changes no rows.
    - A valid save sets alignments.
    - `startGame` creates 7 role rows, with the Drunk row showing the shown Townsfolk and `info_is_true = 'false'`.
    - Starting twice throws `INVALID_STATE`.
- [ ] Red, green, commit `feat: role draw, setup validation, game start`.

### Task 6: Phone state and the view-once reveal

**Files:** Create `src/server/phone.ts` and `phone.test.ts`.

**Interfaces:**
```ts
export type PhoneView =
  | { screen: 'lobby'; displayName: string; seatNumber: number }
  | { screen: 'reveal_ready'; displayName: string }
  | { screen: 'waiting'; displayName: string };
export function phoneView(db: Db, seat: SeatRow): Promise<PhoneView>; // lobby/setup → 'lobby'; released & unviewed info → 'reveal_ready'; else 'waiting'
export interface RevealCard { kind: 'role' | 'role_reminder'; characterName: string; team: 'townsfolk' | 'outsider' | 'minion' | 'demon'; abilityText: string }
export function revealNext(db: Db, seat: SeatRow): Promise<RevealCard | null>; // atomically stamps viewed_at; oldest first
```
The card is built from `shown_character_id`. The Drunk's card is a Townsfolk card, so the phone never learns they are the Drunk.

- [ ] Tests:
  - Before the start, `phoneView` returns `lobby`.
  - After the start, it returns `reveal_ready`. After `revealNext`, it returns `waiting`, and a second `revealNext` returns null.
  - `JSON.stringify(phoneView(...))` never contains the character's id or name.
  - The Drunk's card shows the shown Townsfolk with team `townsfolk`.
  - Two concurrent `revealNext` calls give exactly one card: `Promise.all` of two calls yields one non-null.
  - After `resendRole`, `reveal_ready` comes back and the reminder card reveals once.
- [ ] Red, green, commit `feat: phone view and view-once reveal`.

### Task 7: API routes

**Files:**
- Create `src/server/http.ts` (helpers) and `src/server/http.test.ts`.
- Create route files under `src/app/api/`:
  - `groups/route.ts` (POST create)
  - `groups/[code]/route.ts` (GET public info)
  - `groups/[code]/admin/route.ts` (POST enter admin code → cookie)
  - `groups/[code]/players/route.ts` (GET `?q=`)
  - `games/route.ts` (POST create; requires the admin cookie)
  - `join/route.ts` (POST)
  - `games/[gameId]/me/route.ts` (GET → PhoneView)
  - `games/[gameId]/reveal/route.ts` (POST → RevealCard | null)
  - `games/[gameId]/st/route.ts` (GET → ST view, below)
  - `games/[gameId]/st/seats/route.ts` (POST reorder; DELETE `?seatId=` release)
  - `games/[gameId]/st/draw/route.ts` (POST → suggested assignment)
  - `games/[gameId]/st/setup/route.ts` (POST SetupInput)
  - `games/[gameId]/st/start/route.ts` (POST)
  - `games/[gameId]/st/resend-role/route.ts` (POST `{seatId}`)
- Create `src/server/stView.ts`. Its ST view is `{ game: { id, roomCode, status, playerCount, currentPhase, isPractice }, seats: (SeatRow & { revealedRole: boolean; drunkShownCharacterId })[], setup: {...} | null, script: { characters } }`. The ST page is the only place characters go.

**Interfaces (http.ts):**
```ts
export function json(data: unknown, init?: ResponseInit): Response;            // adds Cache-Control: no-store
export function handle(fn: () => Promise<Response>): Promise<Response>;         // AppError → {error: code, details} with httpStatus; other errors → 500 {error:'INTERNAL'} (logged)
export function readJson<T>(req: Request, parse: (v: unknown) => T): Promise<T>; // BAD_REQUEST on invalid
export const cookieNames: { seat(gameId: string): string; st(gameId: string): string; admin(groupId: string): string };
export function setAuthCookie(res: Response, name: string, value: string): Response;
```
- [ ] Tests for `http.ts`:
  - `handle` maps `AppError('NAME_TAKEN')` to status 409 with body `{error:'NAME_TAKEN'}`.
  - An unknown error gives 500 with body `{error:'INTERNAL'}`, without the message.
  - `json` sets `no-store`.
  - The cookie is httpOnly.
- [ ] Routes call services only. Every ST route checks `isStorytellerOf`, and every seat route checks `seatFromToken`; failures give 403.
- [ ] Verify by running a scripted HTTP smoke test (`scripts/smoke.ts`, run with tsx against `npm run dev` on the PGlite fallback). It does:
  1. create group → create game → join 5 players (with separate cookie jars)
  2. draw → setup → start
  3. each player sees `reveal_ready`, reveals once, and a second reveal returns `null`
  4. `/me` responses contain no character names
- [ ] Commit `feat: API routes`.

### Task 8: Themed screens

**Files:**
- Theme: `src/app/globals.css` (theme tokens and base styles) and `src/app/layout.tsx` (fonts, metadata "Clocktower Companion", body background).
- Shared components:
  - `src/components/ui/` (`Button`, `Card`, `Field`, `Screen`, `Sigil`): the Sigil is an original SVG emblem of a clock face and a moon.
  - `src/components/phone/SharedScreen.tsx` (the identical `Waiting` and `Tap to reveal` screen)
  - `src/components/phone/RoleCard.tsx` (10-second view-once card)
- Pages:
  - `src/app/page.tsx` (landing: "Join a game" / "I'm the Storyteller")
  - `src/app/join/page.tsx` (room code → name with suggestions, "Playing as X?")
  - `src/app/play/[gameId]/page.tsx` (polls `/me` every 4s and on focus; lobby / shared screen / role card)
  - `src/app/st/page.tsx` (create group; or open a group with code + admin code; create game)
  - `src/app/st/[gameId]/page.tsx` (lobby list with drag-to-seat, release seat, draw roles, per-seat character select, Drunk shown, bluffs, red herring, validation messages, start game, resend role, live polling every 3s)

Behaviour:
- Pages are client components, and data comes only from `/api`.
- Anything that needs `useParams` or `useSearchParams` sits under a `<Suspense>` boundary, as `cacheComponents` requires.
- The role card hides itself after 10s and drops the card from state.
- Refreshing the page never shows it again (the server already stamped `viewed_at`).
- [ ] Verify:
  - `npm run build` exits 0.
  - In the browser pane on the PGlite dev server, walk through creating a game, joining 5 players (separate tabs), seating, drawing, starting and revealing, at a phone viewport (375×812) and at a desktop size for the ST page.
  - Screenshots confirm the theme, and that the lobby, waiting and reveal screens look identical across roles.
- [ ] Commit `feat: themed player and storyteller screens`.

### Task 9: Docs

- [ ] Update `README.md`: what it is, the features so far, how to run locally (no database needed: it falls back to PGlite), how to connect Supabase (`DATABASE_URL` from Supabase → Connect → Transaction pooler, and the migration commands), the scripts, the license, and the fan-made disclaimer.
- [ ] Add the §5 amendment to the design doc.
- [ ] Commit `docs: README and design amendment for direct Postgres`.
