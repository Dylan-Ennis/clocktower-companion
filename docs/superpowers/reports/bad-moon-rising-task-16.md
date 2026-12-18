# Bad Moon Rising Task 16 verification

Verification ran against `bmr` at `1cf1b4a`, after the branch review fixes merged. The [implementation plan](../plans/2026-12-14-bad-moon-rising.md#task-16-full-check-and-report) and [handoff](../handoffs/2026-12-16-bad-moon-rising.md#task-16-must-also-cover) define the checks below.

## Checks

| Check | Result |
| --- | --- |
| `npm test` | 1,332 passed across 91 files using PGlite |
| `npm run test:pg` | 1,332 passed across 91 files on disposable PostgreSQL 16.16, including all 23 waiting-prompt tests and 67 night-step tests |
| `npm run lint` | Passed |
| `tsc --noEmit --incremental false` | Passed |
| `npm run build` | Passed |
| `npm run e2e` | All 20 Chromium tests passed |
| Golden snapshots | The eight Trouble Brewing snapshots matched their original baselines byte for byte. The three Bad Moon Rising snapshots are the additions since the Trouble Brewing baseline. |

## Browser playthroughs

Two eight-player Bad Moon Rising games exercised the Pukka and Zombuul separately. A seven-player Trouble Brewing game used the same local group. Each player had an isolated browser session, and the Storyteller and table were open alongside them.

- **Pukka.** The Lunatic held the Demon prompt. After release, the header updated while the prompt was open with a role reminder waiting and preserved the Pukka's selected player. The Innkeeper saved the Pukka's prior victim, the Gambler died after a wrong guess, and the Storyteller used the Gossip's picker to kill the selected eligible player. The Goon turned evil and received the private dawn notice.
- **Zombuul.** The Tinker's own-death button updated the phone and table. The first Zombuul execution appeared as a death on the phones and public table while the Storyteller could see that the seat was alive. A recorded yes vote spent the ghost vote. The second execution killed the Zombuul, and the living Mastermind extended play to Day 3. Good won without an extra-day execution.
- **Trouble Brewing and stats.** The Imp's confirmed Night 2 kill appeared publicly at dawn, and executing the Imp gave good the win. Stats showed one game by default, three with practice games included, and two with Bad Moon Rising selected. Excluding practice left the selected script visible with zero results.

## Screenshots

### Storyteller Night 2 panel

![Storyteller Night 2 checklist with confirmed steps and the Gossip's victim picker](bad-moon-rising-task-16/storyteller-night.png)

### Gambler phone prompt

![Gambler phone prompt with one player and one character selected](bad-moon-rising-task-16/character-choice.png)

### Stats script filter

![Local group stats filtered to two Bad Moon Rising practice games](bad-moon-rising-task-16/stats-script-filter.png)

## Existing review findings

The broader revival-order and revived-player prompt cases are recorded in the [branch review PR](https://github.com/Dylan-Ennis/clocktower-companion/pull/7).
