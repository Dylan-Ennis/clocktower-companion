// "Draw from the bag" from a pool the Storyteller ticks: only the ticked characters are dealt, the
// screen says what the pool is short of, and the choice is remembered on this device.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const NAMES = ['Ann', 'Bo', 'Cy', 'Di', 'Ed'];

/** What the five seats hold, in A to Z order. */
async function dealt(page: Page): Promise<string[]> {
  const values: string[] = [];
  for (const name of NAMES) values.push(await page.getByLabel(`Character for ${name}`, { exact: true }).inputValue());
  return values.sort();
}

test('the Storyteller draws from only the characters they tick', async ({ browser }) => {
  const stContext = await browser.newContext({ viewport: { width: 900, height: 1400 } });
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `Pool ${Date.now()}` } })).json();
  const game = await (await st.post('/api/games', { data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true } })).json();
  const phones: BrowserContext[] = [];
  for (const name of NAMES) {
    const c = await browser.newContext();
    expect((await c.request.post('/api/join', { data: { roomCode: game.roomCode, player: { newName: name } } })).ok()).toBe(true);
    phones.push(c);
  }
  const page = await stContext.newPage();
  await page.goto(`/st/${game.gameId}`);

  const draw = page.getByRole('button', { name: 'Draw from the bag', exact: true });
  await expect(draw).toBeEnabled();

  // The checklist opens on request, with the whole script ticked.
  const tick = (name: string) => page.getByRole('checkbox', { name, exact: true });
  await expect(tick('Chef')).toHaveCount(0);
  await page.getByRole('button', { name: 'Choose the pool', exact: true }).click();
  for (const name of ['Chef', 'Butler', 'Baron', 'Imp']) await expect(tick(name)).toBeChecked();

  // Too few of a kind: the screen says so, and there is nothing to draw.
  await page.getByRole('button', { name: 'Untick all Townsfolk', exact: true }).click();
  await expect(page.getByText('Tick at least 3 Townsfolk (0 ticked)', { exact: true })).toBeVisible();
  await expect(draw).toBeDisabled();

  // Five characters for five players.
  for (const name of ['Chef', 'Empath', 'Monk']) await tick(name).check();
  await page.getByRole('button', { name: 'Untick all Outsiders', exact: true }).click();
  await page.getByRole('button', { name: 'Untick all Minions', exact: true }).click();
  await tick('Poisoner').check();
  await expect(page.getByText(/^Tick (at least|the Demon|a Demon)/)).toHaveCount(0);
  await expect(page.getByText('Drawing from 5 of 22 characters', { exact: true })).toBeVisible();
  await expect(draw).toBeEnabled();

  // Every draw deals exactly those five.
  for (let i = 0; i < 4; i++) {
    const answered = page.waitForResponse(r => r.url().endsWith('/st/draw') && r.request().method() === 'POST');
    await draw.click();
    expect((await answered).ok()).toBe(true);
    await expect.poll(() => dealt(page)).toEqual(['chef', 'empath', 'imp', 'monk', 'poisoner']);
  }

  // The server refuses a pool that can't fill the game, and says why.
  const refused = await st.post(`/api/games/${game.gameId}/st/draw`, { data: { pool: ['chef', 'empath', 'poisoner', 'imp'] } });
  expect(refused.status()).toBe(400);
  expect((await refused.json()).details).toEqual(['Tick at least 3 Townsfolk (2 ticked)']);

  // The pool is remembered on this device.
  await page.reload();
  await page.getByRole('button', { name: 'Choose the pool', exact: true }).click();
  await expect(tick('Chef')).toBeChecked();
  await expect(tick('Washerwoman')).not.toBeChecked();
  await expect(tick('Baron')).not.toBeChecked();

  // One tick puts a whole kind back.
  await page.getByRole('button', { name: 'Tick all Townsfolk', exact: true }).click();
  await expect(tick('Washerwoman')).toBeChecked();
  await tick('Imp').uncheck();
  await expect(page.getByText('Tick the Demon', { exact: true })).toBeVisible();
  await expect(draw).toBeDisabled();

  for (const c of [...phones, stContext]) await c.close();
});
