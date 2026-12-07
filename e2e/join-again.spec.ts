// A phone that opens a game's page before it has a seat (a pasted link, say) is told it isn't
// seated. Joining from that page must then show the game, not the same message again.
import { expect, test } from '@playwright/test';

test('a phone told it is not seated can join and then sees the game', async ({ browser }) => {
  const stContext = await browser.newContext();
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `Join again ${Date.now()}` } })).json();
  const game = await (await st.post('/api/games', { data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true } })).json();

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await phone.newPage();

  // The pasted link: this phone has no seat yet.
  await page.goto(`/play/${game.gameId}`);
  await expect(page.getByText("This phone isn't seated in that game.")).toBeVisible();

  // Join from there.
  await page.getByRole('link', { name: 'Join a game' }).click();
  await page.getByPlaceholder('ABCD').fill(game.roomCode);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByPlaceholder('Type your name').fill('Gwen');
  await page.getByRole('button', { name: /Join as new player/ }).click();

  // Back on the game's page, seated.
  await expect(page).toHaveURL(new RegExp(`/play/${game.gameId}$`));
  await expect(page.getByText("You're in the circle")).toBeVisible();
  await expect(page.getByText("This phone isn't seated in that game.")).toBeHidden();

  await phone.close();
  await stContext.close();
});
