# Clocktower Companion

A phone-first companion for running in-person **Blood on the Clocktower** games. Players act privately on their phones instead of closing their eyes, the Storyteller runs the night from a live grimoire, and every game is logged as clean data for stats and analysis.

The Storyteller always makes the calls. The app carries information privately and records it.

> Fan-made and unofficial. Not affiliated with The Pandemonium Institute. Character icons are from [The Pandemonium Institute’s toolmaker library](https://release.botc.app/resources/#character-icons).

## What works today

- **Groups:** a Storyteller creates a group (a friend circle) once. Names, games and stats belong to the group.
- **Games:** create a Trouble Brewing game for 3 to 15 players and get a four-letter room code. The official game starts at 5; a game for 3 or 4 is always saved as a practice game (left out of the stats), the draw deals Townsfolk and the Demon, and the only team rule is exactly one Demon. Players only ever need the room code; the group code and admin code are for the Storyteller and stay tucked under "Group details".
- **Joining:** players open `/join`, enter the code and type their name. Nobody else's name is ever shown: someone already in the group (coming back on a new phone, say) is offered their own name once they have typed it in full, and anyone else joins as a new player. Names are unique within a group, ignoring case and extra spaces. A phone remembers who it belongs to, and nothing else.
- **Seating:** the Storyteller drags players into clockwise order. A seat can be released if a phone dies, and the player rejoins from any device.
- **Setup:** "Draw from the bag" suggests a legal set of characters, including the Baron's extra Outsiders. "Choose the pool" opens a checklist of the script: the draw then deals only from the ticked characters, the screen says what the pool is short of for the player count, and the choice is kept on that device. The Storyteller can override anything: the Drunk's fake Townsfolk, the three Demon bluffs and the Fortune Teller's red herring. One "Start the game" button saves the setup and starts; an invalid setup is refused first, with plain-English reasons.
- **Role reveal:** when the game starts, every phone shows the same "Tap to reveal" card. The role shows for 10 seconds, then is gone for good. The server refuses to send it again, so refreshing doesn't bring it back. The Drunk sees their fake Townsfolk. In games of 7 or more, the evil team learn each other on the role card itself (official rules): each Minion sees who the Demon is, and the Demon sees their Minions and three bluffs (20 seconds for these cards). The Storyteller can re-send a role, team info included.
- **The night:** the Storyteller taps **Dusk** and every phone gets exactly one prompt behind the same "Tap to reveal" card. That's either the player's real form (Poisoner, Monk, Imp, Fortune Teller, Butler) or "Pick the player you suspect most", so every phone looks alike. Choices are never shown back.
- **Live checklist:** the Storyteller's dashboard lists the night in official order, with each choice arriving live, the "why this order matters" hints, and a poisoned toggle per row.
- **The kill:** the Imp's kill is pre-filled from what the app knows (Monk, Soldier, poisoned Imp, Mayor, starpass), and the Storyteller confirms or changes it. A Ravenkeeper killed tonight can be sent their silent second prompt.
- **Evil Twin and Fang Gu (Sects & Violets):** the Storyteller picks the good twin on night 1, and at dawn each twin's phone says who the other is and their character. The first Outsider a Fang Gu would kill becomes an evil Fang Gu and the attacker dies instead, once per game: the app works it out, and the Storyteller confirms it. The Dawn button is greyed out, with the reason, until both are done, and the grimoire marks the good twin for the rest of the game. If the Pit-Hag makes a new Evil Twin, the new pair is marked and the old one reads "Was the good twin". A good player who becomes the Evil Twin is the good twin of the pair.
- **"I understand":** Dawn is greyed out until the Storyteller has read each player's choice and each answer that something affects. They either confirm the result or press "I understand"; an attack that is only understood kills nobody. A choice or a poisoning that changes afterwards must be read again.
- **Affected info:** a row says who poisoned the player or made them drunk, whether a Vortox forces false info, the true answer, and how a Recluse or Spy could change it. The grimoire shows the same as a badge. The Storyteller may send anything; the app never changes a saved answer.
- **Storyteller override:** on every script, the Storyteller can set a player dead or alive (during setup too), change their role and team, and add or remove attached states: the twin pair, poison, drunkenness, the red herring and a used ghost vote. An override changes only what was picked, shows on the phones at once, and is logged with the old and new value.
- **What happens:** nearly every night turn is explained in plain words: whom a kill hits, whom a poison or curse affects, what a character change does, and the true answer for Sects & Violets info. The No Dashii's, Vortox's and Vigormortis's kills are worked out and confirmed like the other Demons'.
- **Dawn:** ends the night and records poison, protection and the Butler's master. Phones only ever see who was alive at dusk, so a kill never shows early. Every phone shows "Night 2" or "Day 3" on a moonlit or sunlit background, the same on every phone.

- **Info:** each info row (Washerwoman, Librarian, Investigator, Chef, Empath, Fortune Teller, Undertaker) comes with the true answer already filled in. The Storyteller adjusts it with a few taps if they want to; there's no Send button, as changes save themselves. At Dawn every row goes out as it stands, the Spy gets the grimoire as it is at dawn, and a player the Demon killed that night gets nothing. The app records whether what was sent is true, and the Storyteller can count a Spy or Recluse registration as true.
- **Dawn release:** at Dawn every phone shows the same "Tap to reveal" card at the same moment: the player's info, "Nothing new for you tonight", or (after the Imp passes the Demon on) their new role. Each card shows once.
- **The Ravenkeeper:** the Storyteller sets the answer in advance: correct info, or a fake, with separate answers for the Spy, the Recluse and the real holder of the fake. A killed Ravenkeeper picks during the night and sees the answer on their Dawn card.

- **The day log:** the Storyteller logs nominations and the vote count (or every vote, with ghost votes), and the app works out the votes needed and who is on the block. Executions, Slayer shots and the Virgin are a tap each, with the result pre-filled (including the Scarlet Woman taking over), and any death can be undone the same day. On the grimoire, **Mark dead** on a living player covers anything else, including a Demon kill the Storyteller forgot to confirm last night (it's recorded as the Demon's kill, under the current day), and **Undo death** takes it back. The Slayer box only appears while a living Slayer (or a Drunk who thinks they are one) still has their shot; a bluffed shot does nothing, so there's nothing to log.
- **Travellers and exile:** the Storyteller picks a Traveller from the 15 official ones (or types a Custom one) and settles their ability by hand. By day a Traveller can be exiled: in person the Storyteller counts the hands, online anyone calls it (the dead too) and every phone answers at once. It needs at least half of everyone at the table, spends no ghost vote and isn't an execution. A phone's **Travellers** button says what each one does and how exile works; it never says whose side they're on.
- **The table screen:** `/table/<room code>` is a page for a TV or shared screen (the link is on the Storyteller's screen). It shows the seats around the table, a headstone and a red name for each dead player, a small ghost while their ghost vote is still ready, and the day timer. It never shows a character, needs no sign-in, and by night it keeps showing the table as it stood at dusk, so a kill appears at Dawn and not before. It can also be heard: press "Turn sounds on" on that screen (a browser allows sound only after a press, so it is off on every fresh load) and it plays one low bell when night falls, and the town bell when the day timer runs out. The sounds are worked out by the app itself, so there are no sound files. Phones never make a sound.
- **The day timer:** by day the Storyteller picks the minutes and starts a timer, then adds or cuts a minute, ends it early or hides it. Every phone and the table screen count down to the same moment. The server holds the end time, so it keeps running if the Storyteller's device sleeps. It is silent on phones and on the Storyteller's screen; the table screen rings the town bell when it runs out, if its sounds are on.
- **Notes and the table on the phone:** while waiting, a phone has two small buttons. **Table** shows the same picture as the TV. **Notes** is the player's own: a line for each other player and a box for anything else, kept only on that phone and never sent anywhere. Dusk or Dawn closes either one, and the notes are still there afterwards.
- **The end of the game:** the app suggests when a team has won (the Demon executed or shot, the Saint executed, the final two, with a hint for the Mayor) and the Storyteller confirms. Every phone then shows who won. Dead players' phones show that they're dead and whether their ghost vote is used. **New game** takes the Storyteller back to the create screen with the same group and room code (the player count can change), and the finished phones show "Join the next game".
- **Confirmations:** hard-to-undo steps (start, dusk, dawn, executions, ending the game, merging players) ask in an in-page box; easy undos don't ask at all.

- **Stats:** each group has a page at `/stats/<group code>` with:
  - games played, and good vs evil wins overall, by player count and by script;
  - the win rate by role;
  - each player's games and wins as good and as evil.

  Every rate shows its game count. Only finished games count, and practice games are hidden unless you tick "Include practice games".
- **Merging players:** a Storyteller with the admin code can merge two names for the same person; their games move to the name kept.
- **CSV export:** "Download all data (CSV)" gives every table for the group's finished games as CSV files in a zip, for Excel or Python. It also has `player_games.csv`, one row per player per game already joined (game, player, character, team, won, survived), which is the easiest file for Tableau; its `player_alias` column ("Player 3") lets you share results without real names. Secret columns (seat tokens, codes, channel names) are left out. Text that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` so spreadsheets don't treat it as a formula; strip it in Python if you need the raw text. The files are UTF-8: in Excel, use Data → From Text/CSV (not double-click) so accented names show correctly.

A full Trouble Brewing game for 3 to 15 players (3 and 4 as practice sizes) runs start to finish with phones only. Next: deploying it (below) and playing a real game. See [the design](docs/superpowers/specs/2026-12-01-clocktower-companion-design.md) and [plans](docs/superpowers/plans).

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
src/app/        pages (player: /join, /play/[id]; Storyteller: /st, /st/[id]; shared screen: /table, /table/[room code])
supabase/       SQL migrations (schema + generated Trouble Brewing seed)
```

## Private table drawings

During the day, open **Table → Draw** to annotate your own table with a pen,
four colors, two widths, stroke eraser, undo/redo, and Clear. Written Notes are
separate. Drawings are private to this browser on this phone and autosave locally;
they are never uploaded or shown on another player's phone or the shared screen.

At dusk, the last observed table and drawing become a read-only daily reference.
Use the Day selector to look back. The next day starts with a copy of your drawing.
If the phone was asleep, the archived table uses its last observed public state;
days it never saw are not invented. Nighttime drawing is disabled.

Only one game's drawing data is retained, as compact strokes in IndexedDB rather
than images. It is deleted when the phone observes the game ending or enters
another game. A closed app cannot learn that a game ended until it opens again.
Blocked or full storage displays a warning; drawing remains usable in memory.
Clearing browser data removes drawings, and they cannot be recovered on a new phone.

## Add to your phone's home screen

On iPhone or iPad, open the site in Safari, use Share → Add to Home Screen,
and keep Open as Web App enabled if offered. On Android, use the browser's
Install app or Add to Home screen menu item.

New installations launch at the main menu, even when installed from a room link.
The app still needs an internet connection for live games. If an existing home
screen icon keeps opening an old room, remove that icon and add the site again
after this update is deployed. An already open app may resume its current game.

App icons reuse the existing clocktower mark; regenerate them with
`node scripts/generate-app-icons.mjs` after changing the Sigil artwork.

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

## Deploy to Vercel

Use two Supabase projects: `clocktower-dev` for trying things out and `clocktower-prod` for real games.

1. **Create `clocktower-prod`** in Supabase (free plan) and keep its database password safe. Settings as in "Connect Supabase" above.
2. **Push the migrations to it** (after they've been tried on dev):
   ```bash
   npx supabase link --project-ref <prod-project-ref>
   npx supabase db push
   ```
3. **Import the repo in Vercel:** Vercel → Add New → Project → pick `clocktower-companion` from GitHub. Framework: Next.js (detected). No build settings to change.
4. **Set the environment variables** on the import screen (or later under Project → Settings → Environment Variables, then **Redeploy**: the `NEXT_PUBLIC_*` values are built into the app, so a change needs a new build):
   | Name | Value |
   |---|---|
   | `DATABASE_URL` | prod's **Transaction pooler** connection string, with the password filled in |
   | `DATABASE_CA_CERT` | optional: Supabase's CA certificate, for a verified TLS connection |
   | `NEXT_PUBLIC_SUPABASE_URL` | prod's project URL (for the instant-update doorbell) |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | prod's anon / publishable key |
   | `SUPABASE_SERVICE_ROLE_KEY` | prod's service role key (server only) |
5. **Deploy.** Without `DATABASE_URL` the production build refuses to start rather than use a throwaway database.
6. **Check it:** `npx tsx scripts/smoke.ts https://<your-app>.vercel.app` plays a 5-player practice game end to end and prints `SMOKE PASSED`. It leaves a practice group ("Smoke Test Group") behind, which stats ignore.

On Vercel each copy of the app keeps at most 3 database connections; Supabase's transaction pooler shares them out.

## Testing

| Command | What it checks |
|---|---|
| `npm test` | The whole suite (581 tests) on an in-memory Postgres (PGlite). |
| `npm run test:pg` | The same suite on a real PostgreSQL server, so the "two phones at once" tests really run at once. Uses a throwaway local server on port 55432, made from the PostgreSQL binaries already installed (set `PG_BIN` if they're not in the default place). Add `-- --remove` to delete its folder afterwards. |
| `npm run e2e` | Real browsers (Playwright). One full game with a Storyteller and seven phones, checking no phone ever shows a character outside its own reveal; and a second game with five phones and a TV, checking the table screen, the day timer and notes. Needs `npx playwright install chromium` once. |
| `npx tsx scripts/smoke.ts [url]` | A full game over HTTP against a running server (defaults to `http://localhost:3000`). |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm test` | Vitest suite |
| `npm run test:pg` | Vitest suite on a throwaway local PostgreSQL |
| `npm run e2e` | Full game in real browsers (Playwright) |
| `npm run lint` | ESLint |
| `npm run seed:gen` | Regenerates the character seed migration from `src/data/characters/*.json` |

## License

[MIT](LICENSE) © 2026 Dylan Ennis
