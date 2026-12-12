# Character Reference Sheet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every player's phone can open a list of the characters on this game's script, with each one's ability and when it wakes.

**Architecture:** The table view the phones already poll gains the game's `scriptId`. A pure helper turns a script's characters into grouped rows with wake labels; a new `CharacterSheet` component renders them, opened from a "Characters" chip on the phone's waiting screen like the existing Table and Notes sheets.

**Tech Stack:** Next.js 16 (App Router), React 19, Tailwind 4, Vitest 4, Playwright, PGlite tests.

**Spec:** `docs/superpowers/specs/2026-12-12-character-sheet-design.md`

## Global Constraints

- Ability text is the existing `abilityText` (our own words). No official card text.
- The sheet shows the whole script, never the bag or the characters in play.
- No vibration or sound. Readable on both the day and the night sky (dark backing, as other sheets).
- Next.js 16: read `node_modules/next/dist/docs/` before any route or page code (none is planned).

## Review Focus

1. A Storyteller who ticked a smaller pool: the sheet must still list the whole script (no leak of what was left out).
2. A player whose phone is on a night prompt or a vote: the chip appears only where Table and Notes appear (the waiting screen), so nothing covers a prompt.
3. Characters that never wake on their own (Saint, Virgin, Slayer): no wake label, not an empty or wrong one.
4. The day sky: the sheet's text must be readable (dark backing behind text, like the Table sheet).
5. The table screen's "shows no character" check: the TV and the phone's Table sheet must still show no character names.

---

### Task 1: The game's script reaches the phones

**Files:**
- Modify: `src/server/table.ts` (TableView type and `tableView` query)
- Test: `src/server/table.test.ts`

**Interfaces:**
- Produces: `TableView.scriptId: string` (e.g. `'trouble-brewing'`).

- [ ] **Step 1: Write the failing test.** In `table.test.ts`, the key guard at line 85 becomes `['now', 'online', 'phase', 'playMode', 'roomCode', 'scriptId', 'seats', 'status', 'timer', 'winningTeam']`, and a new test `it('tells the phones which script the game uses')` asserts `(await tableView(db, gameId)).scriptId === 'trouble-brewing'`.
- [ ] **Step 2: Run it.** `npx vitest run --configLoader runner src/server/table.test.ts` — Expected: FAIL (`scriptId` missing).
- [ ] **Step 3: Implement.** Select `script_id` in `tableView`'s games query and return it as `scriptId`.
- [ ] **Step 4: Run it.** Same command — Expected: PASS.

### Task 2: Grouped rows with wake labels

**Files:**
- Create: `src/lib/characters/sheet.ts`
- Test: `src/lib/characters/sheet.test.ts`

**Interfaces:**
- Consumes: `charactersForScript(scriptId)` from `src/lib/characters`.
- Produces: `scriptSheet(scriptId: string): { team: 'townsfolk' | 'outsider' | 'minion' | 'demon'; label: string; characters: { id: string; name: string; ability: string; wakes: string | null }[] }[]` — four groups in that order, labels `Townsfolk`, `Outsiders`, `Minions`, `Demon`; characters in script order; `wakes` is `'First night'`, `'Each night'` (other nights only), `'First night and each night'`, or `null`.

- [ ] **Step 1: Write the failing tests:** four groups with those labels and counts 13 / 4 / 4 / 1 for Trouble Brewing; Empath `wakes === 'First night and each night'` and its ability contains "neighbours are evil"; Washerwoman `'First night'`; Monk `'Each night'`; Saint `null`; Ravenkeeper (wakes only when killed) `null`.
- [ ] **Step 2: Run** `npx vitest run --configLoader runner src/lib/characters/sheet.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** from `firstNightOrder` / `otherNightOrder`; a character with `wake === 'triggered'` gets `null`.
- [ ] **Step 4: Run** — Expected: PASS.

### Task 3: The Characters chip and sheet on the phone

**Files:**
- Create: `src/components/phone/CharacterSheet.tsx`
- Modify: `src/components/phone/SharedScreen.tsx` (new `onCharacters?: () => void` chip "Characters", beside Table and Notes)
- Modify: `src/app/play/[gameId]/PlayerPhone.tsx` (sheet `'characters'`, shown only while `waiting`, like `'table'`)
- Test: `e2e/table.spec.ts` (after the private notes section)

**Interfaces:**
- Consumes: `TableView.scriptId`, `scriptSheet()`, `SheetHeader` from `./TableSheet`.
- Produces: `CharacterSheet({ phase, scriptId, onBack })`; heading "Characters"; a `Back` chip.

- [ ] **Step 1: Write the failing browser check** in `e2e/table.spec.ts`: on Cy's phone, `chip(cy, 'Characters').click()`; heading "Characters" visible; the Empath row (`getByRole('listitem').filter({ hasText: 'Empath' })`) contains "neighbours are evil" and "First night and each night"; groups "Townsfolk", "Outsiders", "Minions", "Demon" visible; `chip(cy, 'Back')` returns to "Waiting for the Storyteller…".
- [ ] **Step 2: Run** `npx playwright test e2e/table.spec.ts` (stop any preview on port 3100 first) — Expected: FAIL (no Characters chip).
- [ ] **Step 3: Implement** the chip, the sheet (scrollable list inside a dark `bg-ink/75` card, team colours as the role card uses them), and the `'characters'` sheet in `PlayerPhone`.
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Whole suite:** `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run e2e` — all green. Look at the sheet on the day and night sky on the in-memory preview.
