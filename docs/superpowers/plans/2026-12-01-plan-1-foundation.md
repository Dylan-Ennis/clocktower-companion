# Plan 1: Foundation (scaffold, character data, rules engine core, schema)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A runnable Next.js project in the GitHub repo, containing: the Trouble Brewing character data, the pure rules for setup counts, the night checklist and the prompt each phone gets, and the full database schema with seed data, applied to the dev Supabase project.

**Architecture:** Pure TypeScript rules modules (no database access), unit tested with Vitest. The characters data is a JSON file that drives both the rules and a generated SQL seed migration. Schema is SQL migrations in `supabase/migrations`, with RLS on every table, no policies, and grants to `service_role` only.

**Tech Stack:** Next.js (App Router, `create-next-app@latest`), TypeScript, Tailwind CSS, Vitest, `tsx` for scripts, Supabase CLI (`supabase` npm dev dependency).

**Spec:** [docs/superpowers/specs/2026-12-01-clocktower-companion-design.md](../specs/2026-12-01-clocktower-companion-design.md), which builds on [docs/original-spec.md](../../original-spec.md). Read both.

**Roadmap (later plans, one per build phase, written when the previous one ships):**
Plan 2: groups, create game, join and names, lobby and seating, role draw, role reveal.
Plan 3: night prompts on phones, live ST checklist, doorbell realtime.
Plan 4: info suggestions, true/false checks, dawn release, Ravenkeeper preset answers.
Plan 5: day log, deaths, end game. Plan 6: stats, merge tool, CSV export.
Plan 7: README, Vercel deploy, Playwright full test game.

## Global Constraints

- Node 20 on Windows. Commands must work in PowerShell and Git Bash.
- Repo remote: `https://github.com/Dylan-Ennis/clocktower-companion.git`. Branch `main`.
- Never commit `.env.local` or any key. Never print the contents of `.env.local`.
- Character IDs are the official Script Tool IDs: lowercase, no separators (`fortuneteller`, `scarletwoman`).
- Phase labels match `^[ND][1-9][0-9]*$` (`N1`, `D1`, `N2`, ...).
- Every table: `enable row level security`, no `create policy`, no grants to `anon` or `authenticated`. Grants to `service_role` only.
- `abilityText` is a short summary in our own words (≤ 200 characters). Never paste official card text.
- Supported player counts: 5 to 15 (no travellers in v1).
- The decoy prompt copy is exactly `Pick the player you suspect most`.
- Don't delete files without asking Dylan first. Use the session scratchpad for throwaway files.

## Review Focus

1. A player count outside 5 to 15 → `distributionFor` throws `RangeError` (Task 3).
2. The Drunk seated with no shown character → `buildNightChecklist` throws, instead of silently skipping them (Task 4).
3. After a starpass, the new Imp is a former Minion → the checklist and prompt use the seat's *current* character, not the starting one (Tasks 4 and 5).
4. A dead Poisoner, Imp or Monk → no checklist step for them, and their phone gets the decoy (Tasks 4 and 5).
5. Exactly 7 players versus 6 on night 1 → minion and demon info steps appear at 7 and not at 6 (Task 4).

---

### Task 1: Scaffold the project and push the first commit

**Files:**
- Create: the Next.js app at repo root (via `create-next-app`), `vitest.config.ts`, `.env.example`, `LICENSE` (MIT, "Copyright (c) 2026 Dylan Ennis"), `README.md` (stub: one paragraph plus "Status: in development"), `src/lib/sanity.test.ts`
- Modify: `package.json` (scripts), `.gitignore`
- Keep: `docs/` as is

**Interfaces:**
- Produces: `npm test` (Vitest, runs `src/**/*.test.ts`) and `npm run build`, for every later task. The import alias `@/*` → `src/*`.

- [ ] **Step 1:** In the session scratchpad, run `npx create-next-app@latest web --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm`, accepting defaults for any other prompt. Copy the contents of `web/` into the repo root. The repo root already has `docs/`, which must not be overwritten. Record the Next.js version in the commit message.
- [ ] **Step 2:** `npm i -D vitest tsx supabase`. Add the scripts `"test": "vitest run"`, `"test:watch": "vitest"` and `"seed:gen": "tsx scripts/generate-seed.ts"`. Create `vitest.config.ts` with the `@` alias resolving to `./src`, `environment: 'node'` and `globals: true`. Add `"vitest/globals"` to `compilerOptions.types` in `tsconfig.json`, because the tests use `describe`/`it`/`expect` without imports.
- [ ] **Step 3:** Write `src/lib/sanity.test.ts` with `expect(1 + 1).toBe(2)`. Run `npm test` → 1 passed.
- [ ] **Step 4:** Make sure `.gitignore` contains `.env*` with the exception `!.env.example`, plus `supabase/.temp`. Create `.env.example` listing these empty names: `NEXT_PUBLIC_SUPABASE_URL=`, `NEXT_PUBLIC_SUPABASE_ANON_KEY=`, `SUPABASE_SERVICE_ROLE_KEY=`, `SUPABASE_DB_PASSWORD=`.
- [ ] **Step 5:** `npm run build` → exits 0.
- [ ] **Step 6:** `git init -b main`, `git remote add origin https://github.com/Dylan-Ennis/clocktower-companion.git`, add everything, and commit `chore: scaffold Next.js app with Vitest, MIT license, design docs`.
- [ ] **Step 7 (Dylan signs in):** `git push -u origin main`. A GitHub sign-in window will open, and Dylan signs in. Verify with `git ls-remote origin main`, which shows a hash.

---

### Task 2: Trouble Brewing character data

**Files:**
- Create: `src/lib/characters/types.ts`, `src/data/characters/trouble-brewing.json`, `src/lib/characters/index.ts`
- Test: `src/lib/characters/troubleBrewing.test.ts`

**Interfaces:**
- Produces (in `types.ts`):
  ```ts
  export type Team = 'townsfolk' | 'outsider' | 'minion' | 'demon' | 'traveller';
  export type Alignment = 'good' | 'evil';
  export type ActionType = 'choose_one_player' | 'choose_two_players' | 'info_only' | 'on_death'
    | 'see_grimoire' | 'receive_only' | 'day_ability' | 'none';
  export type Wake = 'dusk' | 'triggered';
  export type Trigger = 'died_tonight';
  export type SpecialStepKind = 'dusk' | 'minion_info' | 'demon_info' | 'dawn';
  export interface Character {
    id: string; name: string; team: Team; defaultAlignment: Alignment; edition: 'tb';
    firstNightOrder: number | null; otherNightOrder: number | null;
    actionType: ActionType; canTargetSelf: boolean; promptTitle: string | null;
    wake: Wake; trigger: Trigger | null; abilityText: string; hints: string[];
  }
  export interface SpecialStep { kind: SpecialStepKind; order: number; minPlayers: number | null }
  export interface ScriptData {
    id: 'trouble-brewing'; name: string; isOfficial: boolean; characterIds: string[];
    firstNight: SpecialStep[]; otherNights: SpecialStep[];
  }
  ```
- Produces (in `index.ts`): `getScript(id: string): ScriptData`, `getCharacter(id: string): Character` (throws `Error('Unknown character: <id>')`), `charactersForScript(scriptId: string): Character[]`, in `characterIds` order.

JSON shape: `{ "script": ScriptData, "characters": Character[] }`. Values pinned by the spec:
- Night order numbers are the spec's list positions. First night: poisoner 4, washerwoman 5, librarian 6, investigator 7, chef 8, empath 9, fortuneteller 10, butler 11, spy 12. Other nights: poisoner 2, monk 3, scarletwoman 4, imp 5, ravenkeeper 6, empath 7, fortuneteller 8, undertaker 9, butler 10, spy 11. Every other order is `null`, including the Drunk, who acts at their shown character's position.
- Special steps. First night: dusk 1, minion_info 2 (minPlayers 7), demon_info 3 (minPlayers 7), dawn 13. Other nights: dusk 1, dawn 12.
- `promptTitle`: poisoner `Choose a player to poison`, butler `Choose your Master`, monk `Choose a player to protect`, imp `Choose a player to kill`, fortuneteller `Choose two players`, ravenkeeper `You died tonight. Choose a player to learn their character.` Every other character is `null`.
- `canTargetSelf`: false for butler and monk; true for everyone else.
- `hints`: copy the spec's "Why this order matters" bullets onto the matching characters. Poisoner: the first bullet. Monk: the second. Imp: the fourth. Ravenkeeper, empath, fortuneteller and undertaker: the third. Drunk: the sixth. Poisoner, slayer and virgin: the fifth.

- [ ] **Step 1: Write the failing test**

```ts
import { getScript, charactersForScript, getCharacter } from '@/lib/characters';

const script = getScript('trouble-brewing');
const chars = charactersForScript('trouble-brewing');
const byOrder = (key: 'firstNightOrder' | 'otherNightOrder') =>
  chars.filter(c => c[key] !== null).sort((a, b) => a[key]! - b[key]!).map(c => c.id);

describe('Trouble Brewing data', () => {
  it('has the 22 official ids', () => {
    expect(script.characterIds).toEqual(['washerwoman','librarian','investigator','chef','empath',
      'fortuneteller','undertaker','monk','ravenkeeper','virgin','slayer','soldier','mayor',
      'butler','drunk','recluse','saint','poisoner','spy','scarletwoman','baron','imp']);
  });
  it('splits 13/4/4/1 with matching alignments', () => {
    const count = (t: string) => chars.filter(c => c.team === t).length;
    expect([count('townsfolk'), count('outsider'), count('minion'), count('demon')]).toEqual([13, 4, 4, 1]);
    chars.forEach(c => expect(c.defaultAlignment).toBe(['minion','demon'].includes(c.team) ? 'evil' : 'good'));
  });
  it('first night order matches the official sheet', () => {
    expect(byOrder('firstNightOrder')).toEqual(['poisoner','washerwoman','librarian','investigator',
      'chef','empath','fortuneteller','butler','spy']);
  });
  it('other night order matches the official sheet', () => {
    expect(byOrder('otherNightOrder')).toEqual(['poisoner','monk','scarletwoman','imp','ravenkeeper',
      'empath','fortuneteller','undertaker','butler','spy']);
  });
  it('special steps', () => {
    expect(script.firstNight).toEqual([
      { kind: 'dusk', order: 1, minPlayers: null }, { kind: 'minion_info', order: 2, minPlayers: 7 },
      { kind: 'demon_info', order: 3, minPlayers: 7 }, { kind: 'dawn', order: 13, minPlayers: null }]);
    expect(script.otherNights).toEqual([
      { kind: 'dusk', order: 1, minPlayers: null }, { kind: 'dawn', order: 12, minPlayers: null }]);
  });
  it('action types', () => {
    expect(Object.fromEntries(chars.map(c => [c.id, c.actionType]))).toEqual({
      washerwoman: 'info_only', librarian: 'info_only', investigator: 'info_only', chef: 'info_only',
      empath: 'info_only', fortuneteller: 'choose_two_players', undertaker: 'info_only',
      monk: 'choose_one_player', ravenkeeper: 'on_death', virgin: 'day_ability', slayer: 'day_ability',
      soldier: 'none', mayor: 'none', butler: 'choose_one_player', drunk: 'none', recluse: 'none',
      saint: 'none', poisoner: 'choose_one_player', spy: 'see_grimoire', scarletwoman: 'none',
      baron: 'none', imp: 'choose_one_player' });
  });
  it('only the Ravenkeeper is triggered', () => {
    expect(chars.filter(c => c.wake === 'triggered').map(c => [c.id, c.trigger])).toEqual([['ravenkeeper', 'died_tonight']]);
    chars.filter(c => c.id !== 'ravenkeeper').forEach(c => expect(c.trigger).toBeNull());
  });
  it('choosers have prompt titles; Butler and Monk cannot pick themselves', () => {
    chars.filter(c => c.actionType.startsWith('choose_') || c.actionType === 'on_death')
      .forEach(c => expect(c.promptTitle).toBeTruthy());
    expect(getCharacter('butler').canTargetSelf).toBe(false);
    expect(getCharacter('monk').canTargetSelf).toBe(false);
    expect(getCharacter('imp').canTargetSelf).toBe(true);
  });
  it('ability summaries are short and present', () => {
    chars.forEach(c => { expect(c.abilityText.length).toBeGreaterThan(0); expect(c.abilityText.length).toBeLessThanOrEqual(200); });
  });
  it('unknown id throws', () => { expect(() => getCharacter('nope')).toThrow('Unknown character: nope'); });
});
```

- [ ] **Step 2:** `npm test` → FAIL (module not found).
- [ ] **Step 3:** Write `types.ts`, the JSON and `index.ts` (import the JSON with `resolveJsonModule`; assert its shape with the types).
- [ ] **Step 4:** `npm test` → all pass.
- [ ] **Step 5:** Commit `feat: Trouble Brewing character data`.

---

### Task 3: Setup counts

**Files:**
- Create: `src/lib/rules/setup.ts`
- Test: `src/lib/rules/setup.test.ts`

**Interfaces:**
- Produces: `export interface Distribution { townsfolk: number; outsider: number; minion: number; demon: number }` and `distributionFor(playerCount: number, opts?: { baronInPlay?: boolean }): Distribution`. With the Baron in play: outsiders +2, townsfolk −2. Throws `RangeError` outside 5 to 15 or for non-integers.

- [ ] **Step 1: Write the failing test**

```ts
import { distributionFor } from '@/lib/rules/setup';
const table: Record<number, [number, number, number, number]> = {
  5: [3,0,1,1], 6: [3,1,1,1], 7: [5,0,1,1], 8: [5,1,1,1], 9: [5,2,1,1], 10: [7,0,2,1],
  11: [7,1,2,1], 12: [7,2,2,1], 13: [9,0,3,1], 14: [9,1,3,1], 15: [9,2,3,1] };
describe('distributionFor', () => {
  it.each(Object.entries(table))('%s players', (n, [t, o, m, d]) => {
    expect(distributionFor(Number(n))).toEqual({ townsfolk: t, outsider: o, minion: m, demon: d });
  });
  it('Baron adds two outsiders', () => {
    expect(distributionFor(5, { baronInPlay: true })).toEqual({ townsfolk: 1, outsider: 2, minion: 1, demon: 1 });
    expect(distributionFor(12, { baronInPlay: true })).toEqual({ townsfolk: 5, outsider: 4, minion: 2, demon: 1 });
  });
  it.each([4, 16, 7.5, 0])('rejects %s', n => { expect(() => distributionFor(n)).toThrow(RangeError); });
});
```

- [ ] **Step 2:** `npm test -- setup` → FAIL.
- [ ] **Step 3:** Implement it with the table as a constant.
- [ ] **Step 4:** `npm test -- setup` → PASS.
- [ ] **Step 5:** Commit `feat: setup distribution`.

---

### Task 4: Night checklist builder

**Files:**
- Create: `src/lib/rules/nightChecklist.ts`
- Test: `src/lib/rules/nightChecklist.test.ts`

**Interfaces:**
- Consumes: `getScript`, `getCharacter`, `charactersForScript` (Task 2).
- Produces:
  ```ts
  export interface NightSeat { seatId: string; characterId: string /* current */; drunkShownCharacterId: string | null; isAlive: boolean }
  export interface NightContext { scriptId: string; night: number; playerCount: number; seats: NightSeat[];
    executedToday: boolean; becameDemonTodaySeatId: string | null }
  export type ChecklistStep =
    | { kind: 'dusk' | 'minion_info' | 'demon_info' | 'dawn' }
    | { kind: 'character'; seatId: string; characterId: string; actingAs: string; isDrunk: boolean;
        trigger: Trigger | null; hints: string[] };
  export function buildNightChecklist(ctx: NightContext): ChecklistStep[];
  ```
Rules:
- Night 1 uses `firstNightOrder` and `script.firstNight`; later nights use `otherNightOrder` and `otherNights`.
- A special step with `minPlayers` appears only when `playerCount >= minPlayers`.
- Only living seats get steps.
- The Drunk acts at `drunkShownCharacterId`'s position, with `characterId: 'drunk'`, `actingAs: <shown>` and `isDrunk: true`. If the Drunk has no shown character, it throws `Error('Drunk seat <id> needs a shown character')`.
- Undertaker only when `executedToday`.
- The `scarletwoman` step appears only for the seat `becameDemonTodaySeatId`, with `characterId: 'scarletwoman'` and `actingAs: 'scarletwoman'`. It's in addition to that seat's own `imp` step.
- The Ravenkeeper step carries `trigger: 'died_tonight'`.
- `hints` come from the acting character.
- Ties in order keep seat order.

- [ ] **Step 1: Write the failing test**

```ts
import { buildNightChecklist, NightSeat } from '@/lib/rules/nightChecklist';
const s = (seatId: string, characterId: string, o: Partial<NightSeat> = {}): NightSeat =>
  ({ seatId, characterId, drunkShownCharacterId: null, isAlive: true, ...o });
const base = [s('s1','poisoner'), s('s2','washerwoman'), s('s3','drunk',{ drunkShownCharacterId: 'librarian' }),
  s('s4','chef'), s('s5','empath'), s('s6','imp'), s('s7','ravenkeeper'), s('s8','monk')];
const ctx = (o = {}) => ({ scriptId: 'trouble-brewing', night: 1, playerCount: 8, seats: base,
  executedToday: false, becameDemonTodaySeatId: null, ...o });
const ids = (steps: any[]) => steps.map(x => x.kind === 'character' ? `${x.seatId}:${x.actingAs}` : x.kind);

describe('buildNightChecklist', () => {
  it('first night, 8 players', () => {
    expect(ids(buildNightChecklist(ctx()))).toEqual(['dusk','minion_info','demon_info','s1:poisoner',
      's2:washerwoman','s3:librarian','s4:chef','s5:empath','dawn']);
    const drunk = buildNightChecklist(ctx()).find((x: any) => x.seatId === 's3') as any;
    expect(drunk).toMatchObject({ characterId: 'drunk', actingAs: 'librarian', isDrunk: true });
  });
  it('other night, no execution', () => {
    const steps = buildNightChecklist(ctx({ night: 2 }));
    expect(ids(steps)).toEqual(['dusk','s1:poisoner','s8:monk','s6:imp','s7:ravenkeeper','s5:empath','dawn']);
    expect((steps.find((x: any) => x.actingAs === 'ravenkeeper') as any).trigger).toBe('died_tonight');
  });
  it('undertaker only after an execution', () => {
    const seats = [...base, s('s9','undertaker')];
    expect(ids(buildNightChecklist(ctx({ night: 2, seats, playerCount: 9 })))).not.toContain('s9:undertaker');
    expect(ids(buildNightChecklist(ctx({ night: 2, seats, playerCount: 9, executedToday: true }))))
      .toEqual(['dusk','s1:poisoner','s8:monk','s6:imp','s7:ravenkeeper','s5:empath','s9:undertaker','dawn']);
  });
  it('6 players: no minion or demon info on night 1', () => {
    expect(ids(buildNightChecklist(ctx({ playerCount: 6 })))).not.toContain('minion_info');
    expect(ids(buildNightChecklist(ctx({ playerCount: 7 })))).toContain('demon_info');
  });
  it('dead players are skipped', () => {
    const seats = base.map(x => x.seatId === 's1' ? { ...x, isAlive: false } : x);
    expect(ids(buildNightChecklist(ctx({ night: 2, seats })))).not.toContain('s1:poisoner');
  });
  it('uses current character after a starpass', () => {
    const seats = base.map(x => x.seatId === 's1' ? { ...x, characterId: 'imp' } : x.seatId === 's6' ? { ...x, isAlive: false } : x);
    expect(ids(buildNightChecklist(ctx({ night: 3, seats })))).toEqual(['dusk','s8:monk','s1:imp','s7:ravenkeeper','s5:empath','dawn']);
  });
  it('Scarlet Woman who became the Imp today', () => {
    const seats = [...base.map(x => x.seatId === 's6' ? { ...x, isAlive: false } : x), s('s9','imp')];
    expect(ids(buildNightChecklist(ctx({ night: 2, seats, playerCount: 9, becameDemonTodaySeatId: 's9' }))))
      .toEqual(['dusk','s1:poisoner','s8:monk','s9:scarletwoman','s9:imp','s7:ravenkeeper','s5:empath','dawn']);
  });
  it('Drunk without a shown character throws', () => {
    const seats = [s('s1','drunk'), ...base.slice(1).filter(x => x.characterId !== 'drunk')];
    expect(() => buildNightChecklist(ctx({ seats }))).toThrow('Drunk seat s1 needs a shown character');
  });
  it('carries hints', () => {
    const p = buildNightChecklist(ctx()).find((x: any) => x.actingAs === 'poisoner') as any;
    expect(p.hints.join(' ')).toMatch(/no working ability/);
  });
});
```

- [ ] **Step 2:** `npm test -- nightChecklist` → FAIL.
- [ ] **Step 3:** Implement `buildNightChecklist`. Merge special steps and character steps into one list sorted by order number.
- [ ] **Step 4:** `npm test -- nightChecklist` → PASS.
- [ ] **Step 5:** Commit `feat: night checklist builder`.

---

### Task 5: Phone prompts

**Files:**
- Create: `src/lib/rules/prompts.ts`
- Test: `src/lib/rules/prompts.test.ts`

**Interfaces:**
- Consumes: `getCharacter` (Task 2), `NightSeat` (Task 4).
- Produces:
  ```ts
  export interface PlayerPrompt { count: 1 | 2; title: string; header: string | null; allowSelf: boolean;
    recordAs: 'night_action' | 'suspicion' }
  export const DECOY_PROMPT: PlayerPrompt; // { count: 1, title: 'Pick the player you suspect most', header: null, allowSelf: false, recordAs: 'suspicion' }
  export function duskPromptFor(seat: NightSeat, night: number, becameDemonTodaySeatId: string | null): PlayerPrompt;
  export function triggeredPromptFor(characterId: string): PlayerPrompt; // throws if the character's wake !== 'triggered'
  ```
Rules:
- The acting character is `drunkShownCharacterId` for the Drunk, otherwise `characterId`.
- A real prompt needs all three: the seat is alive, the character's `wake === 'dusk'`, and its action type is `choose_one_player` or `choose_two_players`.
- The character must also act tonight: a non-null `firstNightOrder` on night 1, a non-null `otherNightOrder` later.
- Otherwise the seat gets `DECOY_PROMPT`.
- The seat `becameDemonTodaySeatId` gets the Imp prompt with `header: 'You are now the Imp'`.

- [ ] **Step 1: Write the failing test**

```ts
import { duskPromptFor, triggeredPromptFor, DECOY_PROMPT } from '@/lib/rules/prompts';
const seat = (characterId: string, o = {}) => ({ seatId: 'x', characterId, drunkShownCharacterId: null, isAlive: true, ...o });
const real = (title: string, o = {}) => ({ count: 1, title, header: null, allowSelf: true, recordAs: 'night_action', ...o });

describe('duskPromptFor', () => {
  it('Poisoner every night', () => {
    expect(duskPromptFor(seat('poisoner'), 1, null)).toEqual(real('Choose a player to poison'));
    expect(duskPromptFor(seat('poisoner'), 2, null)).toEqual(real('Choose a player to poison'));
  });
  it('Monk and Imp only after night 1', () => {
    expect(duskPromptFor(seat('monk'), 1, null)).toEqual(DECOY_PROMPT);
    expect(duskPromptFor(seat('monk'), 2, null)).toEqual(real('Choose a player to protect', { allowSelf: false }));
    expect(duskPromptFor(seat('imp'), 1, null)).toEqual(DECOY_PROMPT);
    expect(duskPromptFor(seat('imp'), 2, null)).toEqual(real('Choose a player to kill'));
  });
  it('Butler and Fortune Teller', () => {
    expect(duskPromptFor(seat('butler'), 1, null)).toEqual(real('Choose your Master', { allowSelf: false }));
    expect(duskPromptFor(seat('fortuneteller'), 3, null)).toEqual(real('Choose two players', { count: 2 }));
  });
  it.each(['empath','chef','spy','soldier','virgin','ravenkeeper','scarletwoman','undertaker'])('%s gets the decoy', id => {
    expect(duskPromptFor(seat(id), 2, null)).toEqual(DECOY_PROMPT);
  });
  it('Drunk uses the shown character', () => {
    expect(duskPromptFor(seat('drunk', { drunkShownCharacterId: 'monk' }), 2, null)).toEqual(real('Choose a player to protect', { allowSelf: false }));
    expect(duskPromptFor(seat('drunk', { drunkShownCharacterId: 'empath' }), 2, null)).toEqual(DECOY_PROMPT);
  });
  it('dead players get the decoy', () => {
    expect(duskPromptFor(seat('imp', { isAlive: false }), 2, null)).toEqual(DECOY_PROMPT);
  });
  it('Scarlet Woman who became the Imp today', () => {
    expect(duskPromptFor(seat('imp'), 2, 'x')).toEqual(real('Choose a player to kill', { header: 'You are now the Imp' }));
  });
  it('decoy copy is fixed', () => {
    expect(DECOY_PROMPT).toEqual({ count: 1, title: 'Pick the player you suspect most', header: null, allowSelf: false, recordAs: 'suspicion' });
  });
});
describe('triggeredPromptFor', () => {
  it('Ravenkeeper', () => {
    expect(triggeredPromptFor('ravenkeeper')).toEqual(real('You died tonight. Choose a player to learn their character.'));
  });
  it('non-triggered characters throw', () => { expect(() => triggeredPromptFor('imp')).toThrow(); });
});
```

- [ ] **Step 2:** `npm test -- prompts` → FAIL.
- [ ] **Step 3:** Implement both functions, reading titles and `canTargetSelf` from the character data. No per-character branches except the Drunk lookup and the became-demon header.
- [ ] **Step 4:** `npm test -- prompts` → PASS.
- [ ] **Step 5:** Commit `feat: dusk and triggered phone prompts`.

---

### Task 6: Database schema, seed, and applying it to dev

**Files:**
- Create: `supabase/config.toml` (via `npx supabase init`), `supabase/migrations/20261201000001_schema.sql`, `src/lib/db/seedSql.ts`, `scripts/generate-seed.ts`, `supabase/migrations/20261201000002_seed_trouble_brewing.sql` (generated)
- Test: `src/lib/db/schema.test.ts`, `src/lib/db/seedSql.test.ts`

**Interfaces:**
- Consumes: `getScript`, `charactersForScript` (Task 2).
- Produces: `buildSeedSql(script: ScriptData, characters: Character[]): string`. The tables and columns below are for Plans 2 to 6.

Schema (snake_case; `id uuid primary key default gen_random_uuid()` unless stated):
- **Enums:**
  - `team`, `alignment`, `action_type`, `wake`: values as in Task 2's types.
  - `game_status`: lobby, setup, in_progress, ended.
  - `win_reason`: demon_executed, demon_killed_by_slayer, final_two, saint_executed, mayor_win, other.
  - `death_cause`: demon_kill, execution, slayer_shot, starpass_self_kill, virgin_trigger, other.
  - `effect`: poisoned, protected, drunk, master, red_herring.
  - `info_type`: two_players_one_character, number, character, grimoire, minion_info, demon_info, role, role_reminder.
  - `info_truth`: true, false, n_a.
  - `role_change_cause`: starpass, scarlet_woman, other.
  - `day_ability_result`: slayer_hit, slayer_miss, virgin_triggered, no_effect.
  - `night_outcome`: kill_succeeded, blocked_by_monk, blocked_by_soldier, mayor_redirect, poisoned_no_effect, not_triggered, recorded.
  - `logging_level`: light, full.
  - `info_view_mode`: view_once.
  - `team_side`: good, evil.
- **Tables:**
  - `characters`: text `id` primary key, plus the Task 2 fields. Columns `first_night_order`, `other_night_order`, `can_target_self`, `prompt_title`, `trigger` (text, nullable), `ability_text`, `hints text[]`.
  - `scripts`: text `id` primary key, `name`, `is_official`, `source_json jsonb`.
  - `script_characters`, `groups`, `players`, `games`, `game_setup`, `seats`, `phases`, `night_actions`, `status_effects`, `info_given`, `role_changes`, `deaths`, `suspicion_picks`, `nominations`, `votes`, `day_abilities`, `events`: exactly the columns in the original spec's tables, plus the design doc §11 additions.
  - `phase` columns are text with check `phase ~ '^[ND][1-9][0-9]*$'`.
- **Constraints:**
  - Unique: `players (group_id, name_key)`, `seats (game_id, player_id)`, `seats (game_id, seat_number)`, `games (room_code) where status <> 'ended'` (partial unique index), and `phases (game_id, phase)`.
  - Foreign keys on every `*_id` column.
- **Access:** every table gets `alter table … enable row level security;` plus `grant select, insert, update, delete on … to service_role;`. Also `revoke all on … from anon, authenticated;`. `events` gets no update or delete grant: `grant select, insert` only.

- [ ] **Step 1: Write the failing tests**

```ts
// src/lib/db/schema.test.ts
import { readFileSync } from 'node:fs';
const sql = readFileSync('supabase/migrations/20261201000001_schema.sql', 'utf8').toLowerCase();
const tables = [...sql.matchAll(/create table (?:public\.)?(\w+)/g)].map(m => m[1]);
describe('schema migration', () => {
  it('creates every table', () => {
    expect(tables.sort()).toEqual(['characters','day_abilities','deaths','events','game_setup','games','groups',
      'info_given','night_actions','nominations','phases','players','role_changes','script_characters','scripts',
      'seats','status_effects','suspicion_picks','votes'].sort());
  });
  it.each(['characters','games','seats','events','info_given'])('%s has RLS enabled', t => {
    expect(sql).toMatch(new RegExp(`alter table (public\\.)?${t} enable row level security`));
  });
  it('every table has RLS enabled', () => {
    tables.forEach(t => expect(sql).toMatch(new RegExp(`alter table (public\\.)?${t} enable row level security`)));
  });
  it('no policies and no grants to anon/authenticated', () => {
    expect(sql).not.toMatch(/create policy/);
    expect(sql).not.toMatch(/grant [^;]* to [^;]*\b(anon|authenticated)\b/);
  });
  it('events is append-only', () => {
    expect(sql).not.toMatch(/grant [^;]*(update|delete)[^;]* on (table )?(public\.)?events/);
  });
});
```

```ts
// src/lib/db/seedSql.test.ts
import { readFileSync } from 'node:fs';
import { buildSeedSql } from '@/lib/db/seedSql';
import { getScript, charactersForScript } from '@/lib/characters';
const out = buildSeedSql(getScript('trouble-brewing'), charactersForScript('trouble-brewing'));
describe('buildSeedSql', () => {
  it('inserts the script, 22 characters and 22 links', () => {
    expect(out).toMatch(/insert into scripts/);
    expect((out.match(/^\s*\('[a-z]+', '/gm) ?? []).length).toBeGreaterThanOrEqual(22);
    expect((out.match(/\('trouble-brewing', '[a-z]+'\)/g) ?? []).length).toBe(22);
  });
  it('escapes single quotes', () => {
    const c = { ...charactersForScript('trouble-brewing')[0], abilityText: "it's" };
    expect(buildSeedSql(getScript('trouble-brewing'), [c])).toContain("it''s");
  });
  it('committed seed migration matches the data file', () => {
    expect(readFileSync('supabase/migrations/20261201000002_seed_trouble_brewing.sql', 'utf8')).toBe(out);
  });
});
```

- [ ] **Step 2:** `npm test -- db` → FAIL.
- [ ] **Step 3:** `npx supabase init` (decline the IDE settings prompts). Write the schema migration as specified above.
- [ ] **Step 4:** Implement `buildSeedSql`: one `insert into scripts`, one multi-row `insert into characters`, one multi-row `insert into script_characters`, ending with a newline. Write `scripts/generate-seed.ts` to write its output to the seed migration path. Run `npm run seed:gen`.
- [ ] **Step 5:** `npm test` → all pass.
- [ ] **Step 6:** Commit `feat: database schema and Trouble Brewing seed` and `git push`.
- [ ] **Step 7 (Dylan does this):** Dylan fills `.env.local` from `.env.example` with the **dev** project's values and runs `npx supabase login`, `npx supabase link --project-ref <dev project ref>` and `npx supabase db push`. Then, in the dev project's Table Editor, Dylan confirms 19 tables exist, `characters` has 22 rows, and each table shows "RLS enabled".
- [ ] **Step 8:** Report Plan 1 done. List every file created or changed (Dylan's standing rule).
