// The table screen, the day timer and notes, in real browsers: a Storyteller, five phones and a
// shared "TV" page. As in full-game.spec.ts, the phones go through the screens a player uses and
// the Storyteller's moves go through its own API unless the step is about the Storyteller's screen.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import data from '../src/data/characters/trouble-brewing.json' with { type: 'json' };

const NAMES = ['Ann', 'Bo', 'Cy', 'Di', 'Ed'];
const ROLES = ['chef', 'empath', 'monk', 'poisoner', 'imp'];
const CHARACTER_NAMES = data.characters.map(c => c.name);

/** The table is public: it must never show a character name. */
async function showsNoCharacter(page: Page, who: string) {
  const text = await page.locator('body').innerText();
  for (const name of CHARACTER_NAMES) {
    expect(new RegExp(`\\b${name}\\b`).test(text), `${who} shows "${name}"`).toBe(false);
  }
}

/** Taps the shared card, closes it, and waits for the phone to settle. */
async function reveal(page: Page) {
  await page.getByRole('button', { name: 'Tap to reveal' }).click();
  const gotIt = page.getByRole('button', { name: /Got it/ });
  await expect(gotIt).toBeVisible();
  await gotIt.click();
  await expect(page.getByText('Waiting for the Storyteller…')).toBeVisible();
}

/** Answers the night prompt with the first of `prefer` that can be chosen (or the first choice). */
async function answer(page: Page, prefer: string[] = []) {
  await page.getByRole('button', { name: 'Tap to reveal' }).click();
  const choices = page.locator('ul[aria-label="Players"] button:not([disabled])');
  await expect(choices.first()).toBeVisible();
  let picked = false;
  for (const name of prefer) {
    const b = choices.filter({ hasText: name });
    if (await b.count()) { await b.first().click(); picked = true; break; }
  }
  if (!picked) await choices.first().click();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Waiting for the Storyteller…')).toBeVisible();
}

test('the table, the timer and notes', async ({ browser }) => {
  const contexts: BrowserContext[] = [];
  const open = async (viewport = { width: 390, height: 844 }) => {
    const c = await browser.newContext({ viewport });
    contexts.push(c);
    return c;
  };

  // ---------------------------------------------------------------- the Storyteller and the TV
  const stContext = await open();
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `Table ${Date.now()}` } })).json();
  const game = await (await st.post('/api/games', { data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true } })).json();
  const stApi = (path: string, body: unknown = {}) => st.post(`/api/games/${game.gameId}/st/${path}`, { data: body });
  const stPage = await stContext.newPage();
  await stPage.goto(`/st/${game.gameId}`);
  await expect(stPage.getByText(game.roomCode).first()).toBeVisible();
  // The Storyteller's screen offers the link for a TV.
  await expect(stPage.getByText(`/table/${game.roomCode}`)).toBeVisible();

  const tablePage = await (await open({ width: 1280, height: 720 })).newPage();
  await tablePage.goto(`/table/${game.roomCode}`);
  const seat = (n: number) => tablePage.locator(`[data-seat="${n}"]`);
  // Before the game: the room code, and how to join.
  await expect(tablePage.getByText(game.roomCode).first()).toBeVisible();
  await expect(tablePage.getByText(/\/join/)).toBeVisible();
  await expect(tablePage.locator('[data-seat]')).toHaveCount(0);

  // ---------------------------------------------------------------- five phones join
  const phones: Page[] = [];
  for (const name of NAMES) {
    const page = await (await open()).newPage();
    await page.goto(`/join?code=${game.roomCode}`);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByPlaceholder('Type your name').fill(name);
    await page.getByRole('button', { name: /Join as new player/ }).click();
    await expect(page.getByText("You're in the circle")).toBeVisible();
    phones.push(page);
  }
  await expect(tablePage.locator('[data-seat]')).toHaveCount(5);
  for (const [i, name] of NAMES.entries()) await expect(seat(i + 1)).toContainText(name);

  // ---------------------------------------------------------------- setup and start
  const view = await (await st.get(`/api/games/${game.gameId}/st`)).json();
  const seatOf = (name: string) => view.seats.find((s: { displayName: string }) => s.displayName === name).id as string;
  const assignments = NAMES.map((n, i) => ({ seatId: seatOf(n), characterId: ROLES[i] }));
  expect((await stApi('setup', { assignments, bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null })).ok()).toBe(true);
  expect((await stApi('start')).ok()).toBe(true);
  for (const page of phones) {
    await expect(page.getByRole('button', { name: 'Tap to reveal' })).toBeVisible();
    await reveal(page);
  }

  await expect(tablePage.getByText('Night 1').first()).toBeVisible();
  await expect(tablePage.locator('[data-seat]')).toHaveCount(5);
  await expect(tablePage.locator('[data-seat][data-dead="false"][data-ghost="none"]')).toHaveCount(5);
  await showsNoCharacter(tablePage, 'the table');

  // ---------------------------------------------------------------- night 1: nobody dies
  expect((await stApi('dusk')).ok()).toBe(true);
  for (const page of phones) await answer(page);
  expect((await stApi('dawn')).ok()).toBe(true);
  for (const page of phones) {
    await expect(page.getByRole('button', { name: 'Tap to reveal' })).toBeVisible();
    await reveal(page);
  }
  await expect(tablePage.getByText('Day 1').first()).toBeVisible();
  await expect(tablePage.locator('[data-seat][data-dead="false"]')).toHaveCount(5);

  // ---------------------------------------------------------------- night 2: the Imp kills Ann
  expect((await stApi('dusk')).ok()).toBe(true);
  await expect(tablePage.getByText('Night 2').first()).toBeVisible();
  for (const [i, page] of phones.entries()) await answer(page, NAMES[i] === 'Ed' ? ['Ann'] : ['Bo', 'Cy']);
  expect((await stApi('kill', { outcome: 'kill_succeeded', diedSeatId: seatOf('Ann'), newImpSeatId: null })).ok()).toBe(true);
  // The kill is confirmed, but the table must not show it before dawn: not live, and not on a fresh load.
  await tablePage.reload();
  await expect(tablePage.locator('[data-seat]')).toHaveCount(5);
  await expect(seat(1)).toHaveAttribute('data-dead', 'false');
  await expect(seat(1)).toHaveAttribute('data-ghost', 'none');

  expect((await stApi('dawn')).ok()).toBe(true);
  await expect(tablePage.getByText('Day 2').first()).toBeVisible();
  await expect(seat(1)).toHaveAttribute('data-dead', 'true');
  await expect(seat(1)).toHaveAttribute('data-ghost', 'ready');
  await expect(tablePage.locator('[data-seat][data-dead="false"]')).toHaveCount(4);
  for (const page of phones) {
    await expect(page.getByRole('button', { name: 'Tap to reveal' })).toBeVisible();
    await reveal(page);
  }

  expect((await stApi('ghost-vote', { seatId: seatOf('Ann'), used: true })).ok()).toBe(true);
  await expect(seat(1)).toHaveAttribute('data-ghost', 'used');
  expect((await stApi('ghost-vote', { seatId: seatOf('Ann'), used: false })).ok()).toBe(true);
  await expect(seat(1)).toHaveAttribute('data-ghost', 'ready');
  await showsNoCharacter(tablePage, 'the table');

  for (const c of contexts) await c.close();
});
