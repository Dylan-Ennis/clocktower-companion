# Plan 8: First playtest feedback

**Goal:** fewer taps and pop-ups for the Storyteller, nothing that can be forgotten, and phones that show the phase.

**Design (agreed in chat, 2026-12-03, after Dylan's first 5-player test):**

1. **Evil team info on the role card.** In games of 7 or more players (official rule; below 7 there is none), the Minions' and the Demon's role cards also carry "Your Demon is …" / "Your Minions: … Three characters not in play: …". It is written at Start, released with the role, and shown on the same card (a longer timer). The night 1 checklist marks those steps as done; nothing to send.
2. **Info goes out at Dawn without a Send button.** Each info row is pre-filled; an edit saves itself. At Dawn every info row with no saved answer goes out as suggested (the Spy's grimoire too). This replaces the original "the ST always presses Send": the ST still controls every answer. The Fortune Teller with no choice gets "Nothing new".
3. **The Ravenkeeper's answer arrives on their Dawn card,** not the moment they pick. No more "Nothing new for you tonight" after they already saw it, and no phone lights up alone mid-night.
4. **New game.** The end-of-game screen has a "New game" button: it opens the create screen for the same group, and the new game reuses the room code (unless another running game took it). Phones of the finished game show "Join the next game" (to `/join?code=…`) once it exists. Room codes only need to be unique among unfinished games; each game stays its own record.
5. **In-page confirmations** replace browser pop-ups, kept only for steps that are hard to undo: Start, Dusk, Dawn, Execute, End game, letting a player choose again, releasing or removing a seat, merging names. Undo buttons and deleting a nomination no longer ask.
6. **One Start button:** it saves the setup and starts; an invalid setup shows its reasons and doesn't start.
7. **Slayer box only when there is a Slayer** (or the Drunk thinks they're the Slayer) alive with the shot unused. The shooter is filled in; bluffed shots aren't logged.
8. **Night and day on phones:** every phone shows "Night 2" / "Day 3" on a night or day background. Public, so identical on every phone.
9. **Group codes tucked away** behind "Group details" on the Storyteller's home screen (shown in full only once, when the group is made).

## Tasks (test-first where there is logic)

- T1 Role-card team info: `startGame` writes `minion_info`/`demon_info` rows (7+ players) released with the role; `revealNext` puts their text on the role card (`teamInfo`); `RoleCard` shows it with a 20 s timer. Tests: setup/phone service tests.
- T2 Dawn auto-send: extract `writeAnswer` from `sendInfo`; `autoSendInfoAtDawn` in `dawn()` sends the suggestion for every unanswered info row (and team info for older N1 games). `answerRavenkeeper` stops releasing at once. Tests: night/nightInfo/nightPhone service tests.
- T3 New game: `createGame(..., previousGameId?)` reuses the ended game's room code (same group); `phoneView` ended carries `nextRoomCode`. Tests: games/phone service tests. UI: EndGamePanel button, StHome `?after=`, phone ended screen.
- T4 UI: `useConfirm` dialog, one Start button, Slayer box via `slayerShooters()` (tested in `lib/rules/day`), InfoBox auto-save, NightPanel special rows, group details.
- T5 Phones: `phase` on phone views (tested), `PhaseBackdrop` + label.
- T6 Full suite, test:pg, e2e, smoke, build, review, commit, push.
