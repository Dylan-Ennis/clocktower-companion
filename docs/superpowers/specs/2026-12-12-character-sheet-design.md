# Character reference sheet — design

Approved by the user on 2026-12-12. A small change.

## Why

In an online test game a player claimed Empath, and another player (not the Empath) forgot whether
the Empath learns about evil neighbours or only the Demon. Every player should be able to check
what any character on the script does, at any time, from their own phone.

This is the first of a larger set of requests (more scripts, custom scripts); it comes first
because it is small and fixes a real problem now.

## Goals

- Every phone can open a list of the characters on this game's script, by day or night.
- Each character shows its name, team and a one-line ability in our own words.
- The sheet shows when a character wakes: the first night, each night, or both.

## Non-goals

- No official card text: the summaries already in the app (`abilityText`, our own words) are used,
  since the official wording belongs to The Pandemonium Institute.
- No characters beyond Trouble Brewing yet (that is the next, separate project).
- No search, filters or jinxes.

## Anti-goals

- The sheet must never reveal which characters are in play or left out of the bag. It always shows
  the whole script, like a printed script sheet.

## Approaches

1. **A Characters button on the phone's main screen (chosen).** Same place as Table and Notes, works
   in person and online, needs no new data on the server beyond the game's script id.
2. Show the list on the TV table screen. Rejected: online games have no TV.
3. Link to the official wiki. Rejected: sends players out of the app mid-game.

## Decisions

- **Where:** a "Characters" chip on the phone's waiting screen beside Table and Notes. It opens a
  sheet like the Table and Notes sheets, with Back.
- **What:** all characters on the game's script, grouped Townsfolk, Outsiders, Minions, Demon,
  in script order; name, team colour, ability summary, and "First night", "Each night" or
  "First night and each night" from the night order (nothing for characters that never wake on
  their own).
- **Which characters:** the whole script (from the game's `script_id`), never the bag. When custom
  scripts exist, it will show the custom list instead.
- **Data:** the table view sent to phones gains the game's `scriptId`; the phone reads the
  characters from the character data bundled with the app.

## Left to the builder

Exact layout and wording of the wake labels, the sheet's styling within the existing sheet look.
