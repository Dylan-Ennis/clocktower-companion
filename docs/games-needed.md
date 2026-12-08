# How many games before a finding means anything

A rough guide, worked out on 2026-12-08 with standard formulas (a 95% confidence interval for a
proportion, and a two-group comparison at 80% power). Practice games don't count. These are
planning numbers, not a substitute for showing the interval on every result.

## 1. One win rate (e.g. "evil wins 40% of our games")

How far off the true value the number could be, either way:

| Games | The figure is good to about |
|---|---|
| 10 | ±30 points |
| 20 | ±21 points |
| 30 | ±18 points |
| 50 | ±14 points |
| 100 | ±10 points |
| 200 | ±7 points |
| 300 | ±6 points |

So with 20 games, "evil wins 40%" really means "somewhere between about 20% and 60%".

## 2. Comparing two situations (e.g. "good wins more when the Spy is in play")

Games needed **in each group** (with the role, and without it) to reliably detect a gap of this
size, from a base win rate of 40%:

| True gap in win rate | Games in each group | Total, if the role is in half the games |
|---|---|---|
| 30 points | 42 | about 85 |
| 20 points | 97 | about 195 |
| 15 points | 173 | about 350 |
| 10 points | 387 | about 775 |

The AI benchmarks found setup effects worth very roughly 10 to 15 points of win rate. Effects
that size are out of reach for one friend group; only very large ones would show.

## 3. One role's own win rate

A role is only in some games. In an 8-player game 5 of the 13 Townsfolk are dealt, so each
Townsfolk appears in about 4 games in 10. To see a role's win rate to ±15 points needs about 40
games with that role, which is about 100 games played.

## What this means for the project

- **Under about 30 games:** describe, don't conclude. Show counts and ranges, and treat every
  pattern as a hypothesis.
- **To claim a result from our own games alone:** about 100 games for a single win rate, more for
  comparisons.
- **The quicker route:** use the 300 public AI game logs from the Bench on the Clocktower study
  for the numbers that need volume, and use our human games as the comparison ("do people show
  the same pattern?").
- **Per-player skill measures** (nomination accuracy, suspicion picks) build up faster, because
  each game gives many data points per player. They are the most promising thing our own data
  can show early.
- **Several groups using the app** multiplies the games. Each group exports only its own data
  today.
