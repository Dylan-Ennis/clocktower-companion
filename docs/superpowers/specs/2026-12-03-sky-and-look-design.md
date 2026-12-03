# The sky, the logo and the fonts — short design

## Why

The game works the way the group wants. Now it should feel like a night of Clocktower: the change
from night to day should feel like an event, and the screens should look nicer and read more easily.
The mood stays dark and eerie. Nothing cartoonish.

## Goals

- Players see a sky that moves when night turns to day and back, always in the same direction.
- A subtle night (pin-point stars, a small moon) and a clearly bright day (golden haze).
- Bigger, nicer text; clear numbers.
- A new logo in the same spirit as the old one.

## Non-goals

- No change to how the game works, to any wording, or to button placement.
- The Storyteller's screen gets no sky (it stays plain so the grimoire is easy to read).
- No sound or vibration.

## Anti-goals

- Anything that differs between phones: every phone shows the same sky and the same move, so the
  sky gives nothing away.
- Anything that makes text hard to read, or competes with a role or info card.

## Approaches considered

- **A turning wheel** (sun and moon on opposite sides of a big disc that rotates). Tried in a
  mockup; it looked cartoonish. Dropped.
- **Slide up and fade** (chosen, from the user's reference video): the old sky drifts up and out
  while the new sky rises from below and fades in. Every change moves upward.
- **A plain cross-fade.** Too little sense of movement; kept only for phones set to reduce motion.

## Decided with the user

- **Where:** everything players see — home, join, the lobby, and the phone during a game (choice B).
  Before a game starts (home, join, lobby) the sky is night.
- **Night:** today's night colours, plus about 16 pin-point stars that twinkle slowly and faintly,
  a small dim crescent moon, and a faint red haze low in the sky.
- **Day:** "golden haze" — bright cream-gold at the top with the sun glowing behind two thin,
  faint cloud wisps, deepening to dark amber-brown at the bottom where text and buttons sit.
  Where the sky is light (the top), the phase label and name turn dark ink.
- **The move:** 4 seconds, eased, always upward. It plays only when the phase changes while the
  page is open; a phone opened later just shows the current sky. With "reduce motion" on, a fade.
- **Logo:** the tower — a clock tower outline under a crescent moon (gold and parchment), replacing
  the clock-face sigil everywhere it appears, keeping the gentle candle flicker.
- **Fonts:** Cinzel Decorative for headings and Cormorant Garamond for text, with plain upright
  (lining) numbers so "1" and "3" read clearly. Body text grows from 18px to about 20px. Fonts and
  logo apply across the whole app, the Storyteller's screen included.

## Left to the builder

- Exact star positions, haze strength and cloud shapes, within the mockups' look.
- How the sky is built (layers behind the page, CSS transitions), as long as it is the same on
  every phone and costs little battery.
- Small size adjustments so nothing overflows on a 375px-wide phone with the bigger text.
