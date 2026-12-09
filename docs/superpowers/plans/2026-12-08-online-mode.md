# Online Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Online game mode with phone nominations, voting around the circle, a town square chat and private chats sealed until the game ends.

**Architecture:** A `play_mode` on each game. Voting is a pure "vote clock" worked out from timestamps (no server timers); the first read or write after the last turn closes it. Chat is stored in Postgres and fetched by phones on the existing doorbell + 4-second refresh; the doorbell stays data-free.

**Tech Stack:** Next.js 16 route handlers, Postgres (PGlite in tests), React 19, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-online-mode-design.md`

## Global Constraints

- In-person games behave exactly as today; every existing test stays green.
- Vote turn: `VOTE_TURN_MS = 10_000`. Order starts with the seat after the nominee, clockwise; the nominee votes last. Eligible: alive, or dead with the ghost vote unused.
- Messages: 1–500 characters, plain text, at most one per second per seat. Private chats have 2 or 3 members.
- Private message text reaches only its members' phones, never the Storyteller, before the game ends.
- No sound or vibration on phones. No message text over the doorbell.
- Online games: `logging_level = 'full'`, not switchable.
- Read `node_modules/next/dist/docs/` before writing route or page code (AGENTS.md).
- One migration: `supabase/migrations/20261208000001_online_mode.sql`. Applied to the live database only when the user says.

## Review Focus

1. A phone casting a vote when it isn't its turn, twice, or after the vote closed → refused.
2. The last turn timing out with nobody tapping → the count is still saved and the block updated on the next read.
3. A Storyteller hand-entering votes while a phone vote runs → refused; after it closes → allowed (a correction).
4. A non-member asking for a private chat's messages (other player, Storyteller, TV) → refused or empty.
5. A dead player with their ghost vote voting Yes → ghost vote used; voting No → kept.

---

### Task 1: Migration and play mode

**Files:** Create `supabase/migrations/20261208000001_online_mode.sql`; modify `src/server/games.ts` (`createGame`), `src/app/api/games/route.ts`, `src/server/day.ts` (`setLoggingLevel`), `src/app/st/StHome.tsx`; test `src/server/onlineMode.test.ts`.

**Interfaces — Produces:** `games.play_mode` (`'in_person' | 'online'`); `nominations.voting_started_at`, `nominations.voting_closed_at`; `votes.voted_at`; tables `conversations`, `conversation_members`, `chat_messages` (columns as in the spec); `createGame(db, { …, playMode?: 'in_person' | 'online' })`.

- [ ] Test: an online game is created with `play_mode = 'online'` and `logging_level = 'full'`; default is `in_person`/`light`; `setLoggingLevel(…, 'light')` on an online game throws `INVALID_STATE`; "New game" after an online game is online.
- [ ] Run, see it fail. Write the migration and the code. Run, see it pass.
- [ ] Create-game screen: an "In person / Online" choice, sent as `playMode`.

### Task 2: The vote clock (pure)

**Files:** Create `src/lib/rules/voteClock.ts`, `src/lib/rules/voteClock.test.ts`.

**Interfaces — Produces:**
`voteOrder(seats: { seatId: string; seatNumber: number; eligible: boolean }[], nomineeSeatId: string): string[]`
`voteClock(order: string[], startedAt: number, taps: { seatId: string; yes: boolean; at: number }[], now: number): { done: boolean; currentSeatId: string | null; turnEndsAt: number | null; settled: { seatId: string; yes: boolean; at: number | null }[] }`

- [ ] Tests: order for nominee in seat 3 of 5 is 4,5,1,2,3; ineligible seats skipped; a tap ends the turn at the tap time; no tap for 10 s settles No (`at: null`) and the next turn starts at +10 s; `done` once all settled; a tap after its own turn ended is ignored.
- [ ] Red, implement, green.

### Task 3: Phone nominations and phone voting (server)

**Files:** Create `src/server/phoneVote.ts`, `src/server/phoneVote.test.ts`, routes `src/app/api/games/[gameId]/nominate/route.ts` (player), `src/app/api/games/[gameId]/vote/route.ts` (player), `src/app/api/games/[gameId]/st/vote-start/route.ts` (ST); modify `src/server/day.ts` (`addNomination` takes `actor`, `setVotes` refuses during an open phone vote), `src/server/table.ts` (`TableView.online`), and the `me`, ST view and table GET routes to call `settleDueVote` first.

**Interfaces — Produces:**
`nominateFromPhone(db, seat: SeatRow, nomineeSeatId: string): Promise<Rings>`
`startVote(db, gameId, nominationId): Promise<Rings>`
`castVote(db, seat: SeatRow, nominationId: string, yes: boolean): Promise<Rings>`
`settleDueVote(db, gameId): Promise<Rings>` (no-op unless a vote's last turn has ended)
`TableView.online: null | { nominations: { nominatorSeatNumber: number; nomineeSeatNumber: number; voteCount: number | null; onTheBlock: boolean }[]; vote: null | { nominationIndex: number; currentSeatNumber: number | null; turnEndsAt: string | null; settled: { seatNumber: number; yes: boolean }[] }; canNominate…` (per-phone flags go on the phone view, not the table).

- [ ] Tests (Review Focus 1, 2, 3, 5 plus): only in online games; only by day; a dead player can't nominate; ST starts the vote; only one vote open; votes saved with `voted_at`; vote count and block updated on close; in-person games unchanged.
- [ ] Red, implement, green.

### Task 4: Phone voting (screens)

**Files:** Modify `src/app/play/[gameId]/PlayerPhone.tsx` (+ a new `src/components/phone/OnlineDay.tsx`), `src/app/st/[gameId]/DayPanel.tsx`, `src/app/table/[roomCode]/TableScreen.tsx`; test `e2e/online-vote.spec.ts`.

- [ ] Browser test: online game to day 1; a phone nominates; the ST starts the vote; each phone votes in turn; one times out; the count shows on the ST screen and the TV.
- [ ] Red, build, green. Look at it on a phone-sized screen.

### Task 5: Town square chat

**Files:** Create `src/server/chat.ts`, `src/server/chat.test.ts`, route `src/app/api/games/[gameId]/chat/route.ts` (player GET/POST), `src/app/api/games/[gameId]/st/chat/route.ts`; screens in `OnlineDay.tsx` and `DayPanel.tsx`; e2e in `e2e/online-chat.spec.ts`.

**Interfaces — Produces:** `postMessage(db, sender: SeatRow | 'st', gameId, { conversationId: string | null; body: string })`, `messagesFor(db, viewer: SeatRow | 'st', gameId, afterId?: string)`.

- [ ] Tests: players post by day only, ST any time; 500-char and 1-per-second limits; body stored as given and returned as text; in-person games refuse.
- [ ] Red, implement, green.

### Task 6: Private chats, the notice and the export

**Files:** Modify `src/server/chat.ts`, `src/server/export.ts` (add `conversations`, `conversation_members`, `chat_messages` for ended games), `src/app/join/JoinFlow.tsx` (the notice), screens; tests in `chat.test.ts`, `export.test.ts`, `e2e/online-chat.spec.ts`.

**Interfaces — Produces:** `openConversation(db, seat, memberSeatIds: string[]): Promise<{ conversationId: string }>`.

- [ ] Tests (Review Focus 4 plus): 2–3 members; same members reuse it; first message each day posts "A and B are talking privately." in the town square; ST and non-members get no private text; export has private messages only for ended games.
- [ ] Red, implement, green.

### Finish

- [ ] `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run e2e` all green; README test count and data dictionary updated; glossary terms added.
- [ ] Ship each piece live only when the user says (migration first).
