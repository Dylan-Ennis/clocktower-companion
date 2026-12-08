// Joining never shows the names other people entered. A phone sees a name from the group only
// when its owner types that name in full (someone coming back on a new phone).
import { expect, test } from '@playwright/test';

test('the join screen shows nobody else\'s name', async ({ browser }) => {
  const stContext = await browser.newContext();
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `Names ${Date.now()}` } })).json();
  const game = await (await st.post('/api/games', { data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true } })).json();
  // Two people are in the group already.
  const others = [];
  for (const name of ['Annabel', 'Zed']) {
    const c = await browser.newContext();
    expect((await c.request.post('/api/join', { data: { roomCode: game.roomCode, player: { newName: name } } })).ok()).toBe(true);
    others.push(c);
  }

  // A new phone reaches "Who are you?".
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await phoneContext.newPage();
  await page.goto('/join');
  await page.getByLabel('Room code').fill(game.roomCode);
  await page.getByRole('button', { name: 'Continue' }).click();
  const name = page.getByLabel('Your name');
  await expect(name).toBeVisible();
  const nobodyShown = async (when: string) => {
    await page.waitForTimeout(900); // longer than the screen waits before it looks a name up
    const text = await page.locator('main').innerText();
    for (const other of ['Annabel', 'Zed', 'Storyteller']) expect(text.includes(other), `${when}: shows "${other}"`).toBe(false);
    await expect(page.getByRole('button', { name: /That.s me/ }), when).toHaveCount(0);
  };

  // Nothing is listed before typing, nor for the start of someone's name.
  await nobodyShown('before typing');
  await name.fill('Ann');
  await nobodyShown('after typing "Ann"');
  await expect(page.getByRole('button', { name: 'Join as new player “Ann”' })).toBeVisible();
  await name.fill('e');
  await nobodyShown('after typing "e"');

  // A name typed in full is offered back to its owner, and only that one.
  await name.fill('annabel');
  await expect(page.getByRole('button', { name: /Annabel.*That.s me/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Join as new player/ })).toHaveCount(0);
  expect(await page.locator('main').innerText()).not.toContain('Zed');

  // The lookup behind the screen gives nothing more than the screen shows.
  const lookup = async (q: string) => (await (await phoneContext.request.get(`/api/rooms/${game.roomCode}/players?q=${encodeURIComponent(q)}`)).json()).players.map((p: { displayName: string }) => p.displayName);
  expect(await lookup('')).toEqual([]);
  expect(await lookup('an')).toEqual([]);
  expect(await lookup('e')).toEqual([]);
  expect(await lookup('ZED')).toEqual(['Zed']);

  // A new name still joins.
  await name.fill('Cy');
  await page.getByRole('button', { name: 'Join as new player “Cy”' }).click();
  await expect(page.getByText("You're in the circle")).toBeVisible();

  for (const c of [...others, phoneContext, stContext]) await c.close();
});
