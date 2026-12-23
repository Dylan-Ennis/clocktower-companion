# Traveller exile vote and the official Traveller list

Status: approved by the user on 2026-12-22, with the Traveller help pop-up added at their request.

## Why

The Storyteller can already seat and remove Travellers in a running game, but the group has no way
to exile one in the app, and every Traveller has to be typed in by hand. This adds both.

## Goals

- Record an exile: who was put up, how many supported it, and whether it passed.
- In person, the Storyteller counts hands. Online, players call and support exiles on their phones.
- Let the Storyteller pick from the 15 official Travellers.
- Let any player read what a Traveller does, and how Travellers and exile work, on their phone.
- Keep exile data apart from nominations, votes and executions, so existing stats don't move.

## Not included

- Automating any Traveller's ability. The Storyteller still runs them.
- Choosing a Traveller's seat, or adding one before the game starts.
- Experimental Travellers and Fabled. "Custom" covers them.

## The rules we follow

From the official wiki's Travellers page and glossary:

- Any player, alive or dead, may call an exile during the day. It is not a nomination.
- Everyone may support it. Dead players keep their ghost vote.
- It passes with support from at least half of all players, alive or dead.
- Several Travellers can be exiled in a day, but each can be called only once a day.
- It is not an execution: the day's execution can still happen.
- Abilities don't change the count. An ability may still keep the exiled Traveller alive.
- Exile cannot end the game by itself: Travellers never count toward evil's last-two win.

Our calls, where those pages are silent:

- "All players" includes every seated Traveller, the one being exiled too. A game of 8 plus 1
  Traveller has 9 players and needs 5.
- An exiled Traveller is dead, stays at the table, and has one ghost vote.
- Only a living Traveller can be exiled.

## Approaches considered

1. **Hands in person, phones online. Chosen by the user.** Costs one new phone screen.
2. Storyteller enters the count in both modes. Smallest, but online players have no hands to raise.
3. Reuse the nomination vote. It would mix exiles into execution and voting stats, and that vote
   spends ghost votes and moves "on the block".

## How it works

### In person

The Storyteller's day panel gains an **Exile** box, shown only while a living Traveller is seated:

```
Exile a Traveller
[ Nora · Bureaucrat v ]   Called by [ optional v ]
Hands up:  [ - ]  5  [ + ]      5 needed of 9
[ Save: exiled ]
```

- The button says what will happen: "Save: exiled" or "Save: not exiled".
- When the count passes, a checkbox appears: "An ability keeps them alive".
- Phones show no exile screen in person. A death shows on phones and the table as any death does.

### Online

- The phone's Nominations sheet gains **Call an exile**, listing living Travellers not yet called
  today. Dead players can use it too. The Storyteller can also start one from the day panel.
- Every phone then shows the exile. Everyone answers at once, not round the circle:

```
Exile Nora (Bureaucrat)?
Called by Ben
4 support · 5 needed of 9
[ Support ]  [ Don't support ]
```

- Names of supporters are shown as they come in, because raised hands are public. A player can
  change their answer until the exile closes. No answer counts as not supporting.
- The Storyteller sees how many have answered and closes it. There is no timer.
- One vote at a time: an exile can't start during a phone nomination vote, or the reverse.

### Results and undo

- Outcomes: `passed`, `passed_survived` (an ability kept them alive), `failed`, `cancelled`.
- `passed` kills the Traveller with the new death cause `exile`. It never triggers anything that
  watches executions, and doesn't use up the day's execution.
- The day log lists today's exiles, each with **Undo** until night falls. Undo removes the exile and
  its death, so it can be called again. Undoing the death from the deaths list does the same thing.

### When something interrupts an open exile

- **The Storyteller starts the night:** refused with "Close the exile first".
- **The Storyteller ends the game:** always allowed. The exile is saved as `cancelled`.
- **The Traveller is removed or dies another way:** the exile is saved as `cancelled`.
- **Another player is removed:** their support is dropped. The number needed stays as it was when
  the exile was called, like a nomination's.

## The Traveller list

- "Add a Traveller" starts with a role picker: the current script's five first, then the other ten,
  then **Custom**, which keeps today's free-text name and ability.
- An official pick fills in the name and ability. A role already seated can't be picked again.
- Good or evil stays the Storyteller's private choice.
- The Traveller's name and ability show to the table exactly as they do now.

Ability text, in our own words. Each line was paraphrased from its wiki page and gets one more check
against it during the build:

| Script | Traveller | Text |
|---|---|---|
| Trouble Brewing | Scapegoat | If someone on your side is about to be executed, you might be executed instead. |
| Trouble Brewing | Gunslinger | Once a day, after the first vote is counted, you may pick one of its voters to die. |
| Trouble Brewing | Beggar | You need a vote token to vote. A dead player may give you theirs, and you learn their side. You can't be drunk or poisoned. |
| Trouble Brewing | Bureaucrat | Each night, pick someone else. Tomorrow their vote counts as three. |
| Trouble Brewing | Thief | Each night, pick someone else. Tomorrow their vote counts as minus one. |
| Bad Moon Rising | Apprentice | On your first night you gain a Townsfolk ability if good, or a Minion ability if evil. |
| Bad Moon Rising | Matron | Each day, you may make up to three pairs of players swap seats. Nobody may leave their seat to talk privately. |
| Bad Moon Rising | Judge | Once per game, when someone else has nominated, you may decide whether that execution goes ahead. |
| Bad Moon Rising | Voudon | Only you and the dead may vote. They need no vote token, and the most votes wins without a majority. |
| Bad Moon Rising | Bishop | Only the Storyteller nominates, and each day includes at least one player from the side against you. |
| Sects & Violets | Barista | Each night, someone is either made sober, healthy and truthfully informed, or able to use their ability twice, until dusk. They learn which. |
| Sects & Violets | Harlot | Each night except the first, pick a living player. If they agree, you learn their character, but you might both die. |
| Sects & Violets | Butcher | After the day's first execution, you may nominate once more, even if you already have. |
| Sects & Violets | Bone Collector | Once per game, on any night but the first, pick a dead player. They regain their ability until dusk. |
| Sects & Violets | Deviant | If the Storyteller says you were funny today, exile can't kill you. |

## The Traveller help pop-up

- Once a Traveller is seated, every phone's waiting screen gains a small **Travellers** button beside
  Table, Notes and Characters. It goes away if no Traveller is left at the table.
- It lights up when a Traveller has joined since this phone last opened it. No sound or vibration.
- The same pop-up opens from a small **?** on the exile screen and beside the Travellers in the
  phone's Table view. It works in person and online, by day and by night.

```
Travellers                                   [ x ]
Nora · Bureaucrat
Each night, pick someone else. Tomorrow their
vote counts as three.

What is a Traveller?
Someone who joins late or may leave early. Everyone
knows their character, but not which side they're on.

How does exile work?
By day, anyone can call for a Traveller's exile, even
a dead player. Everyone can support it, and it doesn't
cost a ghost vote. It needs at least half of all
players: 5 of 9 right now. It isn't an execution.
```

- A Custom Traveller with no ability note says "Ask the Storyteller what they do."
- It shows only what the whole table may know. It never shows or hints at a Traveller's side.
- It belongs to the waiting screen, so it closes by itself when that phone has something to reveal.

## Data

One new migration, which only adds things:

- `exiles`: game, phase, Traveller, caller (optional), support count, player count, number needed,
  outcome, opened and closed times. One row per Traveller per day. No outcome means still open.
- `exile_supports`: one row per online answer (exile, player, supported yes or no).
- `death_cause` gains `exile`.
- `seats.traveller_type`: the official Traveller's id, empty for Custom and for older games.

The export gains `exiles.csv` and `exile_supports.csv`, and `docs/data-dictionary.md` describes both.
Practice games stay flagged as practice. No existing table or stat changes meaning.

## Testing

- Rules: the number needed for odd and even tables; dead players counted; ghost votes untouched.
- Server: once per Traveller per day; both one-at-a-time refusals; each interruption above; undo
  from both places; a passed exile leaves the execution, win check and nomination stats alone.
- List: all 15 present, five per script, unique ids; Custom and older Traveller seats still work.
- Pop-up: hidden with no Travellers, lights up for a new one, clears once opened, never sends a side.
- Browser: one in-person exile, one online exile with several phones, and the pop-up in both.
- The recorded Trouble Brewing games must still save the same data.

## Going live

The migration goes in before the code, because the new code reads the new columns. The friend is
fixing bugs in `day.ts` and the Traveller files, so agree who builds this and bring in the latest
`main` before starting and again before the pull request.

## Left to the builder

Exact spacing, the order of supporters' names, and how the exile code is split into files.
