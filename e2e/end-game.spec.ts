// Ending the game from the Storyteller's screen: the button is always there, every way a game can
// end is offered, and the Mayor's win is not missed when a day ends with no execution.
import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';

const NAMES = ['Ann', 'Bo', 'Cy', 'Di', 'Ed'];
const ROLES = ['mayor', 'chef', 'empath', 'poisoner', 'imp'];

/** A 5-player practice game taken to Day 1, with the Storyteller's page open. */
async function day1(browser: Browser): Promise<{ st: APIRequestContext; stPage: Page; gameId: string; seatIds: string[]; close: () => Promise<void> }> {
  const stContext = await browser.newContext({ viewport: { width: 900, height: 1200 } });
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `End ${Date.now()}` } })).json();
  const game = await (await st.post('/api/games', { data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true } })).json();
  const phones: BrowserContext[] = [];
  for (const name of NAMES) {
    const c = await browser.newContext();
    expect((await c.request.post('/api/join', { data: { roomCode: game.roomCode, player: { newName: name } } })).ok()).toBe(true);
    phones.push(c);
  }
  const view = await (await st.get(`/api/games/${game.gameId}/st`)).json();
  const seatIds: string[] = view.seats.map((s: { id: string }) => s.id);
  const stApi = async (path: string, body: unknown = {}) => expect((await st.post(`/api/games/${game.gameId}/st/${path}`, { data: body })).ok(), path).toBe(true);
  await stApi('setup', { assignments: seatIds.map((seatId, i) => ({ seatId, characterId: ROLES[i] })), bluffs: ['slayer', 'virgin', 'soldier'], drunkShownCharacterId: null, redHerringSeatId: null });
  for (const step of ['start', 'dusk', 'dawn']) await stApi(step);
  const stPage = await stContext.newPage();
  await stPage.goto(`/st/${game.gameId}`);
  await expect(stPage.getByText('Day 1').first()).toBeVisible();
  return { st, stPage, gameId: game.gameId, seatIds, close: async () => { for (const c of [...phones, stContext]) await c.close(); } };
}

test('the Storyteller can end the game at any time and say how it ended', async ({ browser }) => {
  const { stPage, close } = await day1(browser);

  // A real button, there with nothing to suggest.
  const open = stPage.getByRole('button', { name: 'End the game', exact: true });
  await expect(open).toBeVisible();
  await open.click();

  // Every way a game can end.
  const outcomes = stPage.getByRole('radiogroup', { name: 'How the game ended' });
  for (const name of [
    'Good wins: the Demon was executed',
    'Good wins: the Slayer killed the Demon',
    'Good wins: the Mayor, three players left and no execution',
    'Good wins: another way',
    "Evil wins: two players left after the Demon's kill",
    'Evil wins: two players left after an execution',
    'Evil wins: two players left another way',
    'Evil wins: the Saint was executed',
    'Evil wins: another way',
  ]) await expect(outcomes.getByRole('radio', { name, exact: true })).toBeVisible();

  // Nothing is chosen for you when the app has no suggestion.
  const end = stPage.getByRole('button', { name: 'End game', exact: true });
  await expect(end).toBeDisabled();
  await outcomes.getByRole('radio', { name: 'Evil wins: two players left after an execution', exact: true }).click();
  await end.click();
  const dialog = stPage.getByRole('alertdialog');
  await expect(dialog).toContainText('End the game: Evil wins?');
  await dialog.getByRole('button', { name: 'Yes' }).click();

  await expect(stPage.getByText('Game over')).toBeVisible();
  await expect(stPage.getByText('Evil wins', { exact: true })).toBeVisible();
  await expect(stPage.getByText('Two players left after an execution')).toBeVisible();
  await close();
});

test('the Mayor: three alive and no execution is not missed at dusk', async ({ browser }) => {
  const { st, stPage, gameId, seatIds, close } = await day1(browser);
  // Two die by day, leaving the Mayor, the Empath and the Imp; nobody is executed.
  for (const i of [1, 3]) {
    expect((await st.post(`/api/games/${gameId}/st/death`, { data: { seatId: seatIds[i], demonKill: false, scarletWomanTakesOver: false } })).ok()).toBe(true);
  }

  // Going to night instead is questioned first.
  const mayorWin = stPage.getByRole('button', { name: 'No execution today: Good wins (Mayor)', exact: true });
  await expect(mayorWin).toBeVisible();
  await stPage.getByRole('button', { name: 'Dusk: send prompts' }).click();
  const dialog = stPage.getByRole('alertdialog');
  await expect(dialog).toContainText('the Mayor');
  await expect(dialog).toContainText('good wins');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(stPage.getByText('Day 1').first()).toBeVisible();

  // The win itself is one button and a yes.
  await mayorWin.click();
  await expect(dialog).toContainText('End the game: Good wins?');
  await dialog.getByRole('button', { name: 'Yes' }).click();
  await expect(stPage.getByText('Game over')).toBeVisible();
  await expect(stPage.getByText('Good wins', { exact: true })).toBeVisible();
  await expect(stPage.getByText('The Mayor, three players left and no execution')).toBeVisible();
  await close();
});
