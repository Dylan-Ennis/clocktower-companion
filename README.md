# Clocktower Companion

A phone-first companion for running in-person **Blood on the Clocktower** games. Players act privately on their phones instead of closing their eyes, the Storyteller runs the night from a live grimoire, and every game is logged as clean data for stats and analysis.

The Storyteller always makes the calls. The app carries information privately and records it.

> Fan-made and unofficial. Not affiliated with The Pandemonium Institute. All art and styling are original.

## What works today

- **Groups:** a Storyteller creates a group (a friend circle) once. Names, games and stats belong to the group.
- **Games:** create a Trouble Brewing game for 5 to 15 players and get a four-letter room code.
- **Joining:** players open `/join`, enter the code, and pick their name from the group's list or add a new one. Names are unique within a group, ignoring case and extra spaces. A phone remembers who it belongs to, and nothing else.
- **Seating:** the Storyteller drags players into clockwise order. A seat can be released if a phone dies, and the player rejoins from any device.
- **Setup:** "Draw from the bag" suggests a legal set of characters, including the Baron's extra Outsiders. The Storyteller can override anything: the Drunk's fake Townsfolk, the three Demon bluffs and the Fortune Teller's red herring. Invalid setups are refused, with plain-English reasons.
- **Role reveal:** when the game starts, every phone shows the same "Tap to reveal" card. The role shows for 10 seconds, then is gone for good. The server refuses to send it again, so refreshing doesn't bring it back. The Drunk sees their fake Townsfolk. The Storyteller can re-send a role.
- **The night:** the Storyteller taps **Dusk** and every phone gets exactly one prompt behind the same "Tap to reveal" card. That's either the player's real form (Poisoner, Monk, Imp, Fortune Teller, Butler) or "Pick the player you suspect most", so every phone looks alike. Choices are never shown back.
- **Live checklist:** the Storyteller's dashboard lists the night in official order, with each choice arriving live, the "why this order matters" hints, and a poisoned toggle per row.
- **The kill:** the Imp's kill is pre-filled from what the app knows (Monk, Soldier, poisoned Imp, Mayor, starpass), and the Storyteller confirms or changes it. A Ravenkeeper killed tonight can be sent their silent second prompt.
- **Dawn:** ends the night and records poison, protection and the Butler's master. Phones only ever see who was alive at dusk, so a kill never shows early.

- **Info:** each info row (Washerwoman, Librarian, Investigator, Chef, Empath, Fortune Teller, Undertaker) comes with the true answer already filled in. The Storyteller adjusts it with a few taps and sends it. The app records whether what was sent is true, and the Storyteller can count a Spy or Recluse registration as true. Minion info, Demon info (with the bluffs) and the Spy's grimoire are one tap each.
- **Dawn release:** at Dawn every phone shows the same "Tap to reveal" card at the same moment: the player's info, "Nothing new for you tonight", or (after the Imp passes the Demon on) their new role. Each card shows once.
- **The Ravenkeeper:** the Storyteller sets the answer in advance: correct info, or a fake, with separate answers for the Spy, the Recluse and the real holder of the fake. A killed Ravenkeeper sees their answer the moment they pick.

- **The day log:** the Storyteller logs nominations and the vote count (or every vote, with ghost votes), and the app works out the votes needed and who is on the block. Executions, Slayer shots and the Virgin are a tap each, with the result pre-filled (including the Scarlet Woman taking over), and any death can be undone the same day.
- **The end of the game:** the app suggests when a team has won (the Demon executed or shot, the Saint executed, the final two, with a hint for the Mayor) and the Storyteller confirms. Every phone then shows who won. Dead players' phones show that they're dead and whether their ghost vote is used.

- **Stats:** each group has a page at `/stats/<group code>` with:
  - games played, and good vs evil wins overall, by player count and by script;
  - the win rate by role;
  - each player's games and wins as good and as evil.

  Every rate shows its game count. Only finished games count, and practice games are hidden unless you tick "Include practice games".
- **Merging players:** a Storyteller with the admin code can merge two names for the same person; their games move to the name kept.
- **CSV export:** "Download all data (CSV)" gives every table for the group's finished games as CSV files in a zip, for Excel or Python. Secret columns (seat tokens, codes, channel names) are left out. Text that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` so spreadsheets don't treat it as a formula; strip it in Python if you need the raw text. The files are UTF-8: in Excel, use Data → From Text/CSV (not double-click) so accented names show correctly.

Coming next: deploying to Vercel, a full-game browser test, and a tidy-up of the smaller issues noted along the way. See [the design](docs/superpowers/specs/2026-12-01-clocktower-companion-design.md) and [plans](docs/superpowers/plans).

## How privacy is enforced

Phones never talk to the database.

- **Server code decides everything.** Every request goes through server routes (`src/app/api`), which identify the caller from an httpOnly cookie (only a hash is stored) and return just what that caller may see right now.
- **One route carries secrets.** Only `POST /api/games/[id]/reveal` returns role content, and it stamps the card as seen in the same SQL statement, so it works exactly once. A night prompt shows only its own question and the circle of players as it was at dusk.
- **The doorbell carries nothing.** Realtime messages only say "refresh"; each screen then asks the server for its own view.
- **The database is locked.** Every table has row-level security on with no policies, and the public API roles have no grants.
- **Nothing is cached.** All responses are `Cache-Control: no-store`.

## Tech

Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Postgres (Supabase) via `pg` · PGlite for tests and local development · Vitest · dnd-kit.

```
src/lib/        pure game rules (night order, prompts, setup, draw) and character data
src/server/     server-only services: db, games, setup, phone view, auth, http helpers
src/app/api/    thin route handlers
src/app/        pages (player: /join, /play/[id]; Storyteller: /st, /st/[id])
supabase/       SQL migrations (schema + generated Trouble Brewing seed)
```

## Run it locally

You need Node 20+. No database is required: without `DATABASE_URL`, the dev server uses an in-memory Postgres (PGlite), and its data is lost when it stops.

```bash
npm install
npm run dev          # http://localhost:3000
npm test             # unit + service tests (PGlite)
npx tsx scripts/smoke.ts   # end-to-end HTTP smoke test against a running dev server
```

## Connect Supabase

1. Create a Supabase project. In **Settings → API**, keep the Data API on but turn off automatic exposure of new tables. Leave RLS on.
2. Apply the migrations:
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
3. Copy `.env.example` to `.env.local` and set `DATABASE_URL` to the **Transaction pooler** connection string (Supabase → Connect), with your database password filled in. For a verified TLS connection, also set `DATABASE_CA_CERT` to Supabase's CA certificate (Settings → Database → SSL).
4. Optional, for instant updates (the "doorbell"): set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the anon or publishable key) and `SUPABASE_SERVICE_ROLE_KEY` (server only, never `NEXT_PUBLIC_`). In Supabase → Realtime settings, leave public channels allowed. Channel names are long random secrets and messages carry no data. Without these, screens refresh every few seconds instead.
5. Use the same variables in Vercel when you deploy.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm test` | Vitest suite |
| `npm run lint` | ESLint |
| `npm run seed:gen` | Regenerates the character seed migration from `src/data/characters/*.json` |

## License

[MIT](LICENSE) © 2026 Dylan Ennis
