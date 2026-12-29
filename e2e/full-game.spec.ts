// A whole game in real browsers: one Storyteller and seven phones, each with its own cookies.
// The phones are driven through the screens a player uses. The Storyteller's moves go through
// its own API (with its own cookies) to keep the test quick, and its page is checked as it goes.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import data from '../src/data/characters/trouble-brewing.json' with { type: 'json' };
import { understandAllByApi } from './night';

const NAMES = ['Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus'];
const ROLES = ['chef', 'empath', 'monk', 'washerwoman', 'soldier', 'poisoner', 'imp'];
const CHARACTER_NAMES = data.characters.map(c => c.name);

/** Review Focus 5: a phone never shows a character name, except during its own reveal. */
async function showsNoCharacter(page: Page, who: string) {
  const text = await page.locator('body').innerText();
  for (const name of CHARACTER_NAMES) {
    expect(new RegExp(`\\b${name}\\b`).test(text), `${who}'s phone shows "${name}"`).toBe(false);
  }
}

/** Taps the shared card and reads what it shows, then closes it. Returns the card's text. */
async function reveal(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Tap to reveal' }).click();
  const gotIt = page.getByRole('button', { name: /Got it/ });
  await expect(gotIt).toBeVisible();
  const text = await page.locator('body').innerText();
  await gotIt.click();
  await expect(page.getByText('Waiting for the Storyteller…')).toBeVisible();
  return text;
}

test('a whole game, start to finish', async ({ browser }) => {
  const contexts: BrowserContext[] = [];
  const open = async () => {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
    contexts.push(c);
    return c;
  };

  // ---------------------------------------------------------------- the Storyteller sets up
  const stContext = await open();
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `E2E ${Date.now()}` } })).json();
  const game = await (await st.post('/api/games', { data: { groupCode: group.groupCode, playerCount: 7, storyteller: { newName: 'Storyteller' }, isPractice: true } })).json();
  const stPage = await stContext.newPage();
  await stPage.goto(`/st/${game.gameId}`);
  await expect(stPage.getByText(game.roomCode).first()).toBeVisible();

  // ---------------------------------------------------------------- seven phones join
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
  await expect(stPage.getByText('7 / 7 seated')).toBeVisible();

  // ---------------------------------------------------------------- setup and start
  const view = await (await st.get(`/api/games/${game.gameId}/st`)).json();
  const seatOf = (name: string) => view.seats.find((s: { displayName: string }) => s.displayName === name).id as string;
  const assignments = NAMES.map((n, i) => ({ seatId: seatOf(n), characterId: ROLES[i] }));
  expect((await st.post(`/api/games/${game.gameId}/st/setup`, { data: { assignments, bluffs: ['mayor', 'saint', 'investigator'], drunkShownCharacterId: null, redHerringSeatId: null } })).ok()).toBe(true);
  expect((await st.post(`/api/games/${game.gameId}/st/start`)).ok()).toBe(true);

  // Every phone reveals its own role once.
  for (const [i, page] of phones.entries()) {
    await expect(page.getByRole('button', { name: 'Tap to reveal' })).toBeVisible();
    await showsNoCharacter(page, NAMES[i]);
    const card = await reveal(page);
    const own = data.characters.find(c => c.id === ROLES[i])!.name;
    expect(card).toContain(own);
    // 7 players: the evil team learns each other on the role card itself.
    if (ROLES[i] === 'poisoner') expect(card).toMatch(/Your Demon is Gus\./);
    if (ROLES[i] === 'imp') expect(card).toMatch(/Your Minions: Flo\. Three characters not in play: Mayor, Saint, Investigator\./);
    await showsNoCharacter(page, NAMES[i]);
  }

  // ---------------------------------------------------------------- night 1
  expect((await st.post(`/api/games/${game.gameId}/st/dusk`)).ok()).toBe(true);
  for (const [i, page] of phones.entries()) {
    // The private action and the decoys share a fixed confirmation bar, even on a short phone.
    if (ROLES[i] === 'poisoner') await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole('button', { name: 'Tap to reveal' }).click();
    const choices = page.locator('ul[aria-label="Players"] button:not([disabled])');
    await expect(choices.first()).toBeVisible();
    const confirm = page.getByRole('button', { name: 'Confirm' });
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await choices.first().click();
    await confirm.click();
    await expect(page.getByText('Waiting for the Storyteller…')).toBeVisible();
    await showsNoCharacter(page, NAMES[i]);
  }
  await expect(stPage.getByText('7 / 7 chosen')).toBeVisible();

  // The Storyteller saves the Washerwoman's (pre-filled) info; Dawn sends the Chef's and Empath's as suggested.
  const night = (await (await st.get(`/api/games/${game.gameId}/st`)).json()).night;
  const ww = night.rows.find((r: { actingAs?: string }) => r.actingAs === 'washerwoman');
  expect((await st.post(`/api/games/${game.gameId}/st/info`, { data: { seatId: ww.seatId, draft: ww.info.suggestion } })).ok()).toBe(true);
  // Nothing shows on any phone before dawn.
  for (const [i, page] of phones.entries()) {
    await page.reload();
    await expect(page.getByText('Waiting for the Storyteller…')).toBeVisible();
    await showsNoCharacter(page, NAMES[i]);
  }

  // ---------------------------------------------------------------- dawn: every phone gets one card
  await understandAllByApi(st, `/api/games/${game.gameId}`);
  expect((await st.post(`/api/games/${game.gameId}/st/dawn`)).ok()).toBe(true);
  for (const [i, page] of phones.entries()) {
    await expect(page.getByRole('button', { name: 'Tap to reveal' })).toBeVisible();
    const card = await reveal(page);
    if (NAMES[i] === 'Di') expect(card).toMatch(/One of .+ or .+ is the /);
    else if (ROLES[i] === 'chef') expect(card).toMatch(/pairs? of evil players/);
    else if (ROLES[i] === 'empath') expect(card).toMatch(/of your living neighbours/);
    else expect(card).toContain('Nothing new for you tonight.');
    await showsNoCharacter(page, NAMES[i]);
  }

  // ---------------------------------------------------------------- day 1: the Imp is executed
  const { nominationId } = await (await st.post(`/api/games/${game.gameId}/st/nominate`, { data: { nominatorSeatId: seatOf('Ann'), nomineeSeatId: seatOf('Gus') } })).json();
  expect((await st.post(`/api/games/${game.gameId}/st/votes`, { data: { nominationId, count: 4 } })).ok()).toBe(true);
  expect((await st.post(`/api/games/${game.gameId}/st/execute`, { data: { nominationId, scarletWomanTakesOver: false } })).ok()).toBe(true);
  await expect(phones[6].getByText('You are dead · ghost vote ready')).toBeVisible();
  await expect(stPage.getByText(/Good wins/).first()).toBeVisible();

  // ---------------------------------------------------------------- the end
  expect((await st.post(`/api/games/${game.gameId}/st/end`, { data: { winningTeam: 'good', winReason: 'demon_executed', notes: 'e2e' } })).ok()).toBe(true);
  for (const [i, page] of phones.entries()) {
    await expect(page.getByText('Game over')).toBeVisible();
    await expect(page.getByText('Good wins')).toBeVisible();
    await showsNoCharacter(page, NAMES[i]);
  }

  for (const c of contexts) await c.close();
});
