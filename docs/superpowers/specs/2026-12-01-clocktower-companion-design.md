# Clocktower Companion: Design

Date: 2026-12-01
Status: approved by Dylan, 2026-12-01

This design builds on Dylan's original spec, [docs/original-spec.md](../../original-spec.md),
which stays the source of truth for game rules, night order, action types, screens, tables
and "done means". This document records what was decided on top of it and what changes it.
Where the two disagree, this document wins.

Decisions are marked **(Dylan)** when Dylan made them and **(builder call)** when they were
proposed by Claude and not explicitly confirmed by Dylan. Dylan can override any builder call.

## 1. Intent

A phone-first web app for running in-person Blood on the Clocktower (Trouble Brewing only in
v1). It replaces "everyone close your eyes": players act privately on their phones, the
Storyteller (ST) resolves the night from a dashboard in official night order, and the app
logs every game as clean rows for later stats.

Who it's for: Dylan's friend group, first. It's also a public portfolio project, so code
quality, tests and the README matter.

## 2. Goals, non-goals, anti-goals

**Goals:** see the original spec, "Goals" and "Done means".

**Non-goals for v1:** other scripts, travellers, fabled, jinxes, public claims logging,
a separate helper phone for vote logging, combining one person's stats across groups,
accounts or passwords, any AI storyteller.

**Anti-goals (failure even if it works):**
- A player can find out another player's role by watching their phone's behavior: timing,
  buzzes, different screens, or extra prompts.
- A player can get any server response showing their past role, choices or info after the
  moment they were meant to see it.
- The ST has more work than running the night by hand.
- One person's stats get split across spellings, or merged with a different person.

## 3. Constraints

- Hosting: Vercel free tier, plus a hosted Supabase free-tier project (Dylan creates it).
  There is no Docker on the dev machine, so development runs against the hosted Supabase
  project, not a local Supabase.
- Repo: `https://github.com/Dylan-Ennis/clocktower-companion` (public, empty). Secrets
  are never committed; Dylan pastes them into `.env.local` and the Vercel settings themself.
- Dev machine: Windows, Node 20, Git. No GitHub CLI.
- Must work in portrait on iPhone Safari and Android Chrome, with phones that sleep and
  lose connections.

## 4. Approaches considered

1. **Rules in the database.** Phones talk to Supabase directly; Row Level Security and
   Postgres functions enforce privacy; Realtime carries the data. Fastest, fewest moving
   parts, but the game logic ends up in SQL (hard to test, weaker portfolio), and
   RLS + Realtime is easy to get subtly wrong.
2. **Rules in the app's server code. (Chosen by Dylan.)** Phones never touch the
   database. Every read and write goes through Next.js server code, which checks who is
   asking and returns only what they may see right now. Realtime is only a "doorbell"
   with no data in it. All privacy rules live in one place; all game logic is TypeScript
   with unit tests. Costs a little latency per tap.
3. A custom websocket server (for example Socket.io) was dropped: it doesn't fit Vercel's
   free tier and adds a second server to run.

## 5. Architecture (option 2)

- **Next.js App Router + TypeScript + Tailwind**, deployed on Vercel.
- **Amendment (Plan 2):** the server talks to Postgres directly with `pg` over `DATABASE_URL`
  (Supabase's transaction pooler) instead of supabase-js, so each change and its event can be
  written in one transaction. The same SQL runs on PGlite in tests and local dev. Phones still
  never touch the database. Realtime (Plan 3) still uses the Supabase URL and service key.
- **Supabase Postgres** holds all data. RLS is **enabled on every table with no policies**,
  so the public anon key can read and write nothing. Only server code, using the
  service-role key (server-only env var), talks to the database.
- **All player and ST requests go through server code** (route handlers or server actions).
  Each handler: identifies the caller from an httpOnly cookie, loads what it needs, and
  returns a response shaped for that caller and that moment. No handler ever returns rows
  "for the client to filter".
- **Doorbell realtime:** the server sends Supabase Realtime *broadcast* messages with no
  payload beyond a type such as `"refresh"`. Each seat has its own channel named with a
  long random key (stored on the seat, never shown); the ST has one channel per game. On a
  doorbell, the client calls the server to fetch its current view. Clients also refetch
  every ~5 seconds and when the page becomes visible again, because phones sleep and drop
  sockets. **(builder call)**
- **No client-side persistence of game data.** Responses send `Cache-Control: no-store`.
  No service worker. The only things stored on a phone are: the seat cookie (httpOnly),
  and in `localStorage` the group ID and player ID used for "Playing as Dennis?". Neither
  says anything about roles, choices or info. **(builder call, consistent with Dylan's OK
  of "the phone remembers who they are")**
- **Rules engine** as pure TypeScript modules with no database access, unit tested with
  Vitest: night order building, which form each seat gets, kill outcome pre-fill,
  info suggestions and true/false checks, vote thresholds, win checks the ST confirms.
- **End-to-end test**: a Playwright script that runs a full game with one ST browser and
  7 player browser contexts against a test game marked `is_practice`. **(builder call)**

## 6. Identity, groups and names

- **Groups (Dylan agreed).** A group is a friend circle. Every game and every player
  belongs to one group. Name suggestions, stats and CSV exports are per group. One real
  person who plays in two groups is two separate players; no cross-group combining in v1.
- **Group access (builder call):**
  - Creating a group returns a **group code** (short, shareable) and an **admin code**
    (long, secret). The admin code is what lets someone create games in the group.
    The ST's browser remembers the admin code in an httpOnly cookie after first entry.
  - The stats page for a group is opened with the group code. Anyone in the group can
    see it; that's intended.
- **Players pick their own name (Dylan agreed).** On join, a player enters the room code,
  then types their name. The group's existing names appear as suggestions to tap.
  Typing a name that doesn't exist creates a new player.
- **Names are unique within a group, compared case-insensitively and ignoring extra
  spaces (Dylan).** If "Mike R." exists, a new person can't create another "Mike R."; they
  have to choose something different. No automatic suffixes.
- **Returning player:** the phone remembers the group and player ID and asks
  "Playing as <name>?" with "Yes" and "Not me".
- **Two phones, one name in the same game:** the server allows one seat per player per
  game. If a second phone picks a name that's already seated in this game, it's refused
  with "That name is already in this game. Ask the Storyteller." The ST can release a
  seat from the dashboard (for a phone that died or was swapped), which invalidates the
  old seat cookie. **(builder call)**
- **Merge tool:** on the stats page, an ST with the admin code can merge two players in
  the group (all rows move to the kept player; logged in events). **(builder call)**
- **Storyteller in stats:** `games.storyteller_player_id` points at a player in the group.
  The ST picks or types their name at game creation, like players do.

## 7. Seats and cookies

- Joining a game creates a seat with a random **seat token**. The server stores only a
  hash of it and sets the raw token in an httpOnly, Secure, SameSite=Lax cookie scoped to
  that game. That cookie is the only proof of being that seat.
- The ST's game access works the same way with the game's **ST code** (spec: secret ST
  link). Stored hashed.
- Room codes are short (4 to 5 letters, no confusable characters) and only accept joins
  while the game is in the lobby state.

## 8. Privacy behavior (implements the spec's privacy rule)

- **Role reveal, view once (Dylan).** The role is view once only. No hold-to-view for
  roles. Server flow: `POST /reveal` for an unviewed role card returns the role and stamps
  `viewed_at` in the same transaction. Every later request returns "nothing to reveal".
  The phone shows it for ~10 seconds or until "Got it", then clears it from memory.
- **ST re-send of a role** creates a new `info_given` row of type `role_reminder`, which
  can be revealed once, the same way.
- **Info from the ST is view once, always (Dylan).** Hold-to-view is dropped from v1.
  The `info_view_mode` column stays (fixed to `view_once`) so a mode can be added later.
- **Nobody misses their info (Dylan's concern).** A released card waits on the phone
  until the player taps "Tap to reveal"; it is only used up by that tap, so a phone in a
  pocket loses nothing. The ST dashboard shows which seats have revealed (from
  `viewed_at`), so the ST can say "everyone check your phones" and wait until all seats
  show revealed. **The app never vibrates or makes sound (Dylan)**; the ST's
  announcement is the cue.
- **Submissions are never echoed.** After submit, the response is just `{ ok: true }` and
  the phone shows the shared "Submitted" screen. No endpoint returns a player's own
  past submissions. A player can't change a submission once sent. The ST can reopen it.
  **(builder call)**
- **Identical screens.** "Submitted", "Waiting" and "Nothing to do tonight" are one
  component with one text. Prompts all use the same layout. A player whose form is
  "info only" or "none" gets the decoy prompt "Pick the player you suspect most", so every
  living player taps a player each night.
- **Dead players at night** also get the decoy prompt and the same screens. Their picks
  go to `suspicion_picks`. **(builder call)**

## 9. Simultaneous info release at dawn (closes a timing leak)

In person, eyes are closed. With phones, everyone is awake and watching. If the
Washerwoman's phone lights up two minutes into the night and nobody else's does, that's a
leak. So **(builder call)**:

- During the night, the ST prepares and "sends" info from the dashboard. It's saved
  (`sent_at`), but phones aren't notified.
- When the ST taps **Dawn**, every seat in the game gets a doorbell at the same moment and
  shows the same "Tap to reveal" card. Players with nothing get "Nothing new for you
  tonight" behind the same tap.
- A Minion becoming the Imp after a starpass learns it in the same dawn release (they
  don't act as the Imp until the next night).
- **Scarlet Woman becoming the Imp during the day** is different: she must kill that same
  night. Her dusk form is the Imp form with a "You are now the Imp" header. Every phone
  gets its form at dusk, so this creates no timing leak. **(builder call)**
- **Dawn** ends the night phase (`N2` → `D2`) and triggers the release.
- **Ravenkeeper wakes at night, like the real game (Dylan).** When the ST confirms the
  Imp's kill landed on the Ravenkeeper, only the Ravenkeeper's phone gets a second,
  silent prompt (no sound, no vibration): "You died tonight. Choose a player to learn
  their character." Nobody else gets a second prompt. Dylan accepted the small tell of
  one phone's screen changing: players keep their phones out all night anyway, so it
  isn't noticeable.
  - **The ST pre-sets the answer before the Ravenkeeper picks (Dylan).** At the
    Ravenkeeper row, the ST chooses one of:
    - **Correct info:** show the true character of whoever they pick. This is the default
      when the Ravenkeeper is healthy, and the ST can still choose it when they're
      poisoned or the Drunk, to help the town.
    - **Fake info: <character>:** a token picked from a dropdown, shown no matter who they
      pick.
  - When the Ravenkeeper submits, the app fills in the answer and shows it on their
    phone right away (view once). No dawn wait, and no further ST step. The second prompt
    already marks this phone tonight, so showing the answer instantly reveals nothing
    more. **(This is the one exception to "all info at dawn".)**
  - **No answer is ever held back (Dylan).** Any delay would tell the Ravenkeeper they
    picked someone special. Every answer is delivered instantly.
  - **Spy and Recluse are set in advance too (builder call).** When the Spy or the
    Recluse is in play, the Ravenkeeper row also shows "If they pick the Spy, show:" and
    "If they pick the Recluse, show:". Each defaults to that player's true character, and
    the ST can change it before the Ravenkeeper picks.
  - **Which setting wins (Dylan):** if the Ravenkeeper picks the Spy, the Spy row
    decides. If they pick the Recluse, the Recluse row decides. Anyone else gets the main
    setting ("Correct info" or "Fake info: <character>"). So with "Fake info: Imp" and
    the Spy row left at "Spy", picking a Townsfolk shows Imp, and picking the Spy shows
    Spy.
  - **Backup fake (Dylan):** when "Fake info" names a character that's actually in play
    (for example Imp), the row adds "If they pick the real <character>, show instead:
    [▼]". The ST fills it in advance with everything else, so the answer still arrives
    instantly. A fake that isn't in play can never be accidentally true, so the extra
    line doesn't appear for it.
  - **Possible future change (Dylan, not v1):** Storytellers may want to set a
    different fake for each player the Ravenkeeper might pick ("if they pick Anna,
    show Monk; if they pick Ben, show Saint"), instead of one fake for everyone. Revisit
    if Storytellers ask for it after playtesting. Store the preset as a per-player map
    with a default, so this is a UI change and not a data change.
  - Precedence, in order: the Spy row (if they pick the Spy), the Recluse row (if they
    pick the Recluse), the backup fake (if they pick the player whose true character
    equals the fake), then the main setting.
  - `info_given.info_is_true` is computed after the pick, so a "fake" token that happens
    to be true is recorded as true.
  - This keeps the spec's `on_death` action type as written: the form appears only
    after the ST marks the Ravenkeeper killed.
- **Night 1 role reveal** happens before the first night starts, all at once, with the
  same "Tap to reveal" card for everyone.

### 9a. The prompt rule, for every script (Dylan)

One rule covers Trouble Brewing and future scripts:

1. **Every player gets exactly one prompt at dusk, all at the same moment.** That's their
   real form if their ability's choice doesn't depend on anything that happens tonight,
   otherwise the decoy ("pick who you suspect most").
2. **A second, silent prompt goes to one player only when something earlier tonight
   triggers it** (in TB: the Ravenkeeper killed). The ST's checklist shows the trigger at
   that character's night order position, and the app pre-fills it when the condition is
   met. The ST taps to send.
3. **All info arrives in the dawn release,** never mid-night, except the answer to a
   triggered prompt. The ST pre-sets that answer ("correct" or a chosen fake), and it
   shows as soon as the player submits.

This is data, not code per character: each character in the characters data has a
`wake` field (`dusk` or `triggered`) and, for triggered ones, a `trigger` value (TB only
needs `died_tonight`). Adding a script means classifying each new character as dusk or
triggered and adding any new trigger values; this joins the spec's scaling checklist.
If a future script needs so many triggered prompts that they become an obvious tell,
revisit this rule for that script (for example, a second round for everyone).

### 9b. Plan 3 rulings (builder calls, made while building the night)

- **Prompts wait behind the shared "Tap to reveal" card.** A phone lying on the table never
  shows "Choose a player to poison". It costs one tap per player per night. After a refresh
  the prompt sits behind the card again (prompts aren't view-once, since the player must submit).
- **The dusk snapshot.** At Dusk the server records each seat's character, the character it
  acts as, whether it's alive, and its prompt. The checklist, the phones' player lists and
  every pre-fill come from that snapshot, so a kill confirmed mid-night never reaches other
  phones before dawn.
- **Drunk status is automatic** (from the Drunk character). The per-row poisoned control has
  three states: follow the Poisoner, poisoned, or healthy.
- **Kill confirmation** needs the Imp's submission. Changing it undoes the earlier death and
  starpass. It locks once the Ravenkeeper's triggered prompt is sent.
- **Starpass pre-fill:** the Scarlet Woman if she was alive and 5 or more players were alive
  at dusk; otherwise the first living Minion by seat number. Recorded as cause `starpass`.
- **Dawn writes the night's facts:** `status_effects` (poisoned, protected, master) and each
  night action's `was_poisoned`, `was_drunk` and `ability_worked`.

### 9c. Plan 4 rulings (builder calls, made while building info)

- **Every seat gets exactly one card at every dawn**, dead or alive. Seats with no info get
  "Nothing new for you tonight", stored as `info_given` with `info_type = nothing` (stats should
  filter these out). Anything shown earlier that night doesn't count, so the dead Ravenkeeper's
  phone lights up at dawn too.
- **One card per release:** everything released to a player at the same moment is one card. On
  night 1 the Spy gets Minion info and the grimoire together, so nobody taps twice.
- **All dawn cards look alike:** a starpass's new Imp gets "You are now the Imp. …" as a dawn
  card, not a role token. A long card (the grimoire) shows longer: 10 seconds plus 2 per line
  past three, up to 40 seconds.
- **Info cards carry a finished sentence** in `info_text`, written at send time. The structured
  columns are kept for stats. The Librarian's "no Outsiders" is `number 0`. The Fortune
  Teller's yes/no is `number 1/0`.
- **Truth is about the statement, not the ability**: a Drunk Empath shown the right number is
  `true`. When a Spy or Recluse is involved, the check uses real characters. The ST can tick
  "counts as true", stored with `registered_as_note`.
- **Re-sending before dawn replaces** the unreleased row of the same type. Nothing can be sent
  after dawn.
- **Minion info, Demon info and the Spy's grimoire are generated and sent with one tap**, with
  no editing in v1.
- **A starpass's new Imp gets their card at dawn automatically**, since the ST already
  confirmed the kill.
- **Ravenkeeper preset storage:** stored as `{ default, bySeat }` on the Ravenkeeper's dusk
  prompt row, with precedence applied when the map is built. A Ravenkeeper's prompt can't be
  reopened once their answer has been shown.

### 9d. Plan 5 rulings (builder calls, made while building the day)

- **Votes needed** are half the living players, rounded up, counted when the nomination is made.
  On the block is the highest count that meets its threshold; a tie at the top means nobody.
- **Nomination rules are enforced:** the nominator is alive and nominates once a day; each player
  can be nominated once a day. The ST can delete a nomination that wasn't executed.
- **One execution a day.** A Virgin trigger is that day's execution, and the Undertaker reads it
  as one. Executing a dead nominee counts as the execution but adds no death.
- **Poison lasts through the day:** "poisoned today" means poisoned the night before.
- **Pre-fills the ST confirms:** a Slayer shot hits only for a healthy real Slayer's first shot
  at the Demon (a Recluse target is the ST's call). The Virgin triggers on her first nomination
  by a real Townsfolk (a Spy nominator is the ST's call). The Scarlet Woman takes over when the
  Demon dies by day with 5 or more alive and her healthy.
- **The win is only suggested** (Demon dead → good; healthy Saint executed → evil; two left →
  evil; a Mayor hint with three left and no execution). The ST ends the game.
- **Phones show death only when it's public:** by day at once, at night from who was alive at
  dusk. "You are dead · ghost vote ready/used".
- **Ghost votes** are tracked from each vote at the "every vote" level, or by the ST's toggle.
- **Undo** covers today's deaths (execution, Slayer, Virgin, other); night kills are changed in
  the kill box.
- **Nominations record when they were made** (a small schema addition), so the day keeps its
  order and the Virgin's first nomination is known.

## 10. Storyteller dashboard (deltas from the spec)

The spec's six ST screens stand. Additions:
- **Lobby:** a live list of players who have joined; drag to set seat order; "release
  seat" per seat.
- **Night checklist** is built by the rules engine from `characters.first_night_order` /
  `other_night_order`, skipping characters not in play or dead (unless their ability
  says otherwise), and the Minion/Demon info steps under 7 players. Each row shows the
  submission live (via the ST doorbell), the pre-filled suggestion (kill outcome, info),
  and Send/Confirm. The "why this order matters" hints from the spec show as short
  notes on the relevant rows.
- **The Drunk** gets the shown Townsfolk's form and appears in the checklist at that
  Townsfolk's position, marked "Drunk" for the ST.
- **Spy grimoire summary:** generated from the current grimoire as structured info
  (`info_type = grimoire`); the ST can edit it before sending.
- **Logging level** (spec): light by default; full lets the ST record each vote on the
  dashboard. The helper phone is out of v1.

## 11. Data model (deltas from the spec's tables)

All of the spec's tables stay as written, plus:

- **groups:** `id, name, group_code, admin_code_hash, created_at`.
- **players:** add `group_id`, `name_key` (lowercase, trimmed, spaces collapsed);
  unique on `(group_id, name_key)`.
- **games:** add `group_id`; store `st_code_hash` instead of the raw `st_code`;
  add `logging_level` (`light` | `full`) and `current_phase`.
- **seats:** add `seat_token_hash`, `channel_key`, `drunk_shown_character_id` (also kept
  in `game_setup` per the spec), `current_character_id`, `current_alignment`, `is_alive`,
  `released_at`. Seats are unique on `(game_id, player_id)`.
- **info_given:** add `released_at` (set at dawn) alongside `sent_at` and `viewed_at`.
- **reveal state** for the role card uses `info_given` with `info_type = role` for the
  initial reveal, so roles and info share one view-once mechanism.
- **events:** `id, game_id, phase, at, actor (st | seat_id | system), type, payload jsonb`.
  Append-only (no update/delete in code). Every state-changing handler writes its event in
  the same transaction as the change.
- Enums are Postgres enums or check constraints, not free text, for everything with a
  fixed list in the spec.
- **Characters data** lives in a versioned JSON file in the repo, seeded into the
  `characters`, `scripts` and `script_characters` tables by a migration. The app reads
  characters from the database at runtime.
- **Migrations:** SQL files in `supabase/migrations`, applied with the Supabase CLI via
  `npx supabase db push` after Dylan runs `npx supabase login` and links the project
  themself.
- **Two Supabase projects (builder call):** `clocktower-dev` for development, migrations
  under test, and Playwright runs; `clocktower-prod` for real games. Both fit the free
  plan. Migrations go to dev first, then to prod once tested.
- **Secrets during development (builder call):** Dylan fills in `.env.local` (including
  `SUPABASE_DB_PASSWORD` for the dev project). Claude may run commands that *use* the
  file (`npm run dev`, tests, `db push` against dev) but never prints, reads aloud or
  commits its values. Pushing migrations to prod is done by Dylan.
- Stats and CSV exports include only games with `status = ended`.

## 12. Stats and export

As in the spec, scoped to one group, opened with the group code. CSV export of every
table, filtered to that group, as a zip download. Practice games (`is_practice`) are
excluded from stats by default with a toggle to include them. **(builder call)**

### 12a. Plan 6 rulings (builder calls, made while building stats)

- **Stats and the export only use ended games,** so a player with the group code can't read
  the roles of a game in progress. Practice games are left out of stats unless toggled, and are
  always in the export, which has an `is_practice` column.
- **A role** is the character a seat was dealt; **a win** is the seat's final side matching the
  winning team (so a Minion who became the Imp is judged as evil). A player's good and evil
  games come from their final side.
- **The export leaves out secrets:** seat token hashes, channel names, the ST code hash and
  channel, and the admin code hash.
- **CSV formula guard:** text starting with `=`, `+`, `-`, `@`, tab or carriage return gets a
  leading `'`.
- **Merging** needs the admin code. It's refused across groups, for the same player, for two
  players who were in the same game (seated or as Storyteller), and while either is in a game
  that hasn't ended. Every reference moves to the kept player (a test checks the list against
  the database's own foreign keys), the merged player is removed, and each affected game gets a
  `player_merged` event. A merge can't be undone.

### 13b. Plan 7 (real Postgres, deferred fixes, browser test, deploy prep)

Dylan's decisions (2026-12-02): install Playwright and Chromium for a full-game browser test;
fix all 33 deferred minor issues; use the installed PostgreSQL 16 for a throwaway local test
database (stopped and removed afterwards).

- **The suite also runs on real PostgreSQL** (`npm run test:pg`): each test gets a fresh clone of
  a migrated template database, so the concurrency tests really run concurrently. All pass.
- **Nested transactions use savepoints.**
- **Database hardening:** a check on `events.actor`; `deaths.created_at` and nomination times use
  `clock_timestamp()`; a default-privilege backstop for future tables. A game audit
  (`auditGame`) checks that every player a game row names is seated (the Storyteller aside).
- **Builder calls on the deferred list:** the structured info payload (M3) was already resolved
  by Plan 4; a Drunk Librarian whose only Outsider is themself keeps the "0 Outsiders" pre-fill
  with a note to the ST; the export zip carries a `README.txt` explaining the formula guard;
  info truth is checked again at dawn against the final kill (the text stays the ST's).
- **A full game in real browsers** (`npm run e2e`): seven phones through their own screens.
- **Ready to deploy:** README "Deploy to Vercel"; three database connections per copy on Vercel.

## 13. Build order

No game date is set (Dylan), so the spec's build order stands, with the identity work
added in step 2:

1. Repo scaffold, characters data, schema and migrations, rules-engine skeleton with tests
2. Groups, create game, join with room code and name, lobby and seating, role assignment,
   role reveal
3. Night: forms on phones, decoy prompt, live ST checklist, doorbell realtime
4. Info: suggestions, true/false checks, dawn release, view-once reveal
5. Day log, deaths, end game
6. Stats page, merge tool, CSV export
7. README, deploy to Vercel, full test game with fake players

## 13a. Look and feel (Dylan)

The UI should be pleasant and fit the Blood on the Clocktower mood for both players and
the ST: a dark gothic palette (near-black, deep crimson, aged gold, parchment), a serif
display font for headings, and subtle candle-light textures. All art and styling must be
original. No official BotC logos, token art or card layouts. Phones stay
high-contrast with big tap targets. The shared player screens ("Submitted", "Waiting",
"Tap to reveal") get the same treatment so they still look identical.

## 14. Left to the builder

Visual design and component choices, folder layout, exact route names, how the drag-to-seat
works on touch, the room code alphabet, test tooling beyond Vitest and Playwright, and the
precise wording of on-screen text, as long as the shared screens stay identical.

## 15. What Dylan does

- Create two Supabase projects (free plan), `clocktower-dev` and `clocktower-prod`, and
  keep each database password safe. Project settings: Data API **on** (the server's
  Supabase client uses it); automatic exposure / default API grants for new tables
  **off**; automatic RLS **on**. Migrations grant table access to `service_role` only.
- When the code is ready to connect: run `npx supabase login` and link the project, then
  paste the project URL and keys into `.env.local` (never shared with Claude, never
  committed).
- Sign in to GitHub in the pop-up the first time code is pushed.
- Later: import the repo into Vercel and paste the same keys into Vercel's settings.
