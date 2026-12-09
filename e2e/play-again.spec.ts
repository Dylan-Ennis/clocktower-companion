// After a game ends, "New game" (Storyteller) and "Join the next game" (players) must be usable
// straight away. Next.js keeps a page's state when you leave it, so a screen that was busy when
// you left (creating or joining the last game) must not come back still busy.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const ROLES = ['mayor', 'chef', 'empath', 'poisoner', 'imp'];

test('the Storyteller can create, and a player can join, the next game without reloading', async ({ browser }) => {
  test.setTimeout(150_000);
  const stContext = await browser.newContext({ viewport: { width: 900, height: 1200 } });
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `Again ${Date.now()}` } })).json();
  const stPage = await stContext.newPage();
  await stPage.goto('/');
  await stPage.evaluate(g => localStorage.setItem('cc_st_group', JSON.stringify({ groupCode: g.groupCode, name: g.name })), group);

  // The Storyteller creates the first game on the screen, as they would.
  await stPage.goto('/st');
  await stPage.getByLabel('Your name (Storyteller)').fill('Storyteller');
  for (let i = 7; i > 5; i--) await stPage.getByRole('button', { name: 'Fewer players' }).click();
  await stPage.getByRole('button', { name: 'Create game' }).click();
  await stPage.waitForURL(/\/st\/[0-9a-f-]{36}$/);
  const firstId = stPage.url().split('/').pop()!;

  // Ann joins on her phone's screen; the rest join directly.
  const ann = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const annPage = await ann.newPage();
  const roomCode = (await (await st.get(`/api/games/${firstId}/st`)).json()).game.roomCode;
  await joinOnScreen(annPage, roomCode, 'Ann');
  const others = await joinOthers(browser, roomCode);
  await playAndEnd(st, firstId);

  // Storyteller: Home goes back to the Storyteller page without a reload, and Back returns.
  await stPage.getByRole('link', { name: 'Home' }).click();
  await stPage.waitForURL(/\/st$/);
  await expect(stPage.getByRole('button', { name: 'Create game' })).toBeEnabled();
  await stPage.goBack();
  await stPage.waitForURL(new RegExp(`/st/${firstId}$`));

  // Storyteller: "New game", then "Create game" works.
  await stPage.getByRole('button', { name: 'New game', exact: true }).click();
  await stPage.waitForURL(/\/st\?after=/);
  const create = stPage.getByRole('button', { name: 'Create game' });
  await expect(create).toBeEnabled();
  await create.click();
  await stPage.waitForURL(u => /\/st\/[0-9a-f-]{36}$/.test(u.pathname) && !u.pathname.endsWith(firstId));
  const secondId = stPage.url().split('/').pop()!;

  // Ann: "Join the next game", then "Yes, that's me" works.
  await annPage.getByRole('link', { name: 'Join the next game' }).click();
  const go = annPage.getByRole('button', { name: 'Continue' });
  await expect(go.or(annPage.getByRole('button', { name: "Yes, that's me" }))).toBeVisible();
  if (await go.isVisible()) await go.click();
  const yes = annPage.getByRole('button', { name: "Yes, that's me" });
  await expect(yes).toBeEnabled();
  await yes.click();
  await annPage.waitForURL(new RegExp(`/play/${secondId}`));

  for (const c of [ann, stContext, ...others]) await c.close();
});

async function joinOnScreen(page: Page, roomCode: string, name: string) {
  await page.goto(`/join?code=${roomCode}`);
  const go = page.getByRole('button', { name: 'Continue' });
  if (await go.isVisible()) await go.click();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: `Join as new player “${name}”` }).click();
  await page.waitForURL(/\/play\//);
}

async function joinOthers(browser: import('@playwright/test').Browser, roomCode: string) {
  const contexts = [];
  for (const name of ['Bo', 'Cy', 'Di', 'Ed']) {
    const c = await browser.newContext();
    expect((await c.request.post('/api/join', { data: { roomCode, player: { newName: name } } })).ok()).toBe(true);
    contexts.push(c);
  }
  return contexts;
}

async function playAndEnd(st: APIRequestContext, gameId: string) {
  const view = await (await st.get(`/api/games/${gameId}/st`)).json();
  const seatIds: string[] = view.seats.map((s: { id: string }) => s.id);
  const stApi = async (path: string, body: unknown = {}) => expect((await st.post(`/api/games/${gameId}/st/${path}`, { data: body })).ok(), path).toBe(true);
  await stApi('setup', { assignments: seatIds.map((seatId, i) => ({ seatId, characterId: ROLES[i] })), bluffs: ['slayer', 'virgin', 'soldier'], drunkShownCharacterId: null, redHerringSeatId: null });
  await stApi('start');
  await stApi('end', { winningTeam: 'good', winReason: 'other', notes: null });
}
