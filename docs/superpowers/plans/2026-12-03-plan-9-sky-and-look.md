# Plan 9: The sky, the tower logo and the fonts

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players see a moving night/day sky; the app gets the tower logo and bigger, nicer fonts.

**Architecture:** A `Sky` client component paints two fixed layers (night, day) behind the page. A
pure `nextSky()` decides whether a change animates (only a real change after the first known
phase). Stars come from a pure, seeded `starField()` so every phone draws the same sky. The
animation is CSS keyframes (slide up + fade, 4 s; a plain fade with reduced motion).

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind 4, `next/font/google`, Vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-03-sky-and-look-design.md`

## Global Constraints

- The sky is identical on every phone: no randomness at run time, no per-player input.
- A phone that loads mid-phase shows the current sky without animating.
- Every phase change moves upward; 4 s, eased; `prefers-reduced-motion` gets a fade only.
- No wording, game logic or button placement changes. No sound or vibration.
- The Storyteller's pages get no sky (fonts and logo do change there).
- Text must stay readable at 375 px wide with body text at 1.25 rem.

## Review Focus

1. A phone opened during the day animates from night on load (must not).
2. Light text left at the top of the day sky (phase label, name, "You are") unreadable.
3. Two quick phase changes leave both layers hidden or both shown.
4. The sky covering or sitting above page content, or catching taps.
5. Old-style digits ("1" like "I") still showing in Cormorant text.

---

### Task 1: Pure sky logic

**Files:** Create `src/components/sky/sky.ts`, `src/components/sky/sky.test.ts`

**Interfaces — Produces:**
- `type SkyKind = 'night' | 'day'`
- `nextSky(shown: SkyKind | null, wanted: SkyKind | null): { shown: SkyKind | null; animate: boolean }`
- `starField(count: number, seed: number): { x: number; y: number; size: number; opacity: number; delay: number }[]` (x/y in % of the layer, within 4–96 and 8–48)

- [ ] Tests: unknown→known shows without animating; same→same no animation; night→day and day→night animate; known→unknown (null) keeps the shown sky; `starField(16, 7)` is identical on two calls, 16 stars, all inside bounds, sizes 1–2 px.
- [ ] Run `npx vitest run --configLoader runner src/components/sky` — FAIL (module missing), then implement, then PASS.

### Task 2: The Sky component and styles

**Files:** Create `src/components/sky/Sky.tsx`; modify `src/app/globals.css`.

- `Sky({ kind }: { kind: SkyKind | null })`: `fixed inset-0 -z-10 pointer-events-none overflow-hidden`,
  two layers (`sky-night`, `sky-day`), each `absolute inset-[-30%_0]`. Class per layer:
  shown+animate → `sky-in`, shown → `sky-on`, leaving (animate) → `sky-out`, else `sky-off`.
  `kind === null` renders night statically (nothing shown yet counts as unknown).
- CSS: `sky-night` = today's night colours + a faint red haze low (~70%); moon = small crescent
  near top right; stars from `starField(16, 7)` twinkling 5 s. `sky-day` = golden haze:
  `#f4dfae` top → `#e2b26a` → dark amber `#7a4520` by ~45% → `#2a160b` bottom, sun glow at top
  centre, two thin cloud wisps. Keyframes `sky-in` (from translateY(30%) opacity 0), `sky-out`
  (to translateY(-30%) opacity 0, fill forwards), 4 s `cubic-bezier(.45,0,.25,1)`; reduced motion:
  opacity only. Remove the old `body[data-phase]` backgrounds; add `body[data-phase="day"] .sky-ink`
  dark ink colours.
- [ ] `npx tsc --noEmit -p .` and eslint clean.

### Task 3: Sky on the player pages

**Files:** `src/app/page.tsx`, `src/app/join/page.tsx`, `src/app/play/[gameId]/PlayerPhone.tsx`,
`src/components/phone/SharedScreen.tsx`, `RoleCard.tsx`, `InfoCard.tsx`.

- Home and join: `<Sky kind="night" />`. PlayerPhone: `<Sky kind={view ? (phaseKind(phase) ?? 'night') : null} />`
  (lobby and ended = night), keeping the `data-phase` body attribute for `.sky-ink`.
- Top-of-screen labels on SharedScreen, RoleCard, InfoCard get `sky-ink`.
- [ ] Browser check (Task 5).

### Task 4: Tower logo and fonts

**Files:** `src/components/ui/index.tsx` (Sigil draws the tower), `src/app/layout.tsx`, `src/app/globals.css`.

- Sigil keeps its name and `size`/`className` props and flicker; draws the tower from the approved mockup.
- Fonts: `Cinzel_Decorative({ weight: ['400','700'], variable: '--font-display-face' })`,
  `Cormorant_Garamond({ weight: ['500','600','700'], variable: '--font-body-face' })`;
  `--font-display`/`--font-body` point at them; body `font-size: 1.25rem`, weight 500,
  `font-variant-numeric: lining-nums`.
- [ ] tsc, eslint, build.

### Task 5: Check, review, commit

- [ ] Full `npm test`, `npm run e2e`, build.
- [ ] Browser at 375×812: home, join, lobby, a phone at night, the move to day, a day info card,
  the Storyteller screen (no sky, new fonts); a phone reloaded by day shows day at once.
- [ ] Fresh reviewer; fix Critical/Important test-first; commit; push only when the user says.
