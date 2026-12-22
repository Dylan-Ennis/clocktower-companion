import { expect, test, type BrowserContext } from '@playwright/test';

test('the Storyteller can switch scripts without reseating players', async ({ browser }) => {
  const storyteller = await browser.newContext({ viewport: { width: 420, height: 920 } });
  const phones: BrowserContext[] = [];
  try {
    const group = await (await storyteller.request.post('/api/groups', { data: { name: `Script lobby ${Date.now()}` } })).json();
    const game = await (await storyteller.request.post('/api/games', {
      data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true },
    })).json();

    async function join(name: string) {
      const phone = await browser.newContext();
      phones.push(phone);
      const response = await phone.request.post('/api/join', { data: { roomCode: game.roomCode, player: { newName: name } } });
      expect(response.ok()).toBe(true);
      expect((await response.json()).gameId).toBe(game.gameId);
      return phone;
    }

    const first = await join('Ann');
    const phonePage = await first.newPage();
    await phonePage.goto(`/play/${game.gameId}`);
    await expect(phonePage.getByRole('heading', { name: "You're in the circle" })).toBeVisible();

    const page = await storyteller.newPage();
    await page.goto(`/st/${game.gameId}`);
    const script = page.getByLabel('Game script', { exact: true });
    await expect(script).toHaveValue('trouble-brewing');

    async function changeScript(scriptId: string) {
      await script.selectOption(scriptId);
      const saved = page.waitForResponse(response => response.url().endsWith('/st/script') && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Change script', exact: true }).click();
      expect((await saved).ok()).toBe(true);
      await expect.poll(async () => {
        const response = await storyteller.request.get(`/api/rooms/${game.roomCode}/table`);
        return (await response.json()).scriptId;
      }).toBe(scriptId);
      await expect(page.getByText(game.roomCode, { exact: true }).first()).toBeVisible();
      await expect(phonePage.getByRole('heading', { name: "You're in the circle" })).toBeVisible();
    }

    await expect(page.getByText('1 / 5 seated', { exact: true })).toBeVisible();
    await changeScript('bad-moon-rising');

    for (const name of ['Bo', 'Cy', 'Di', 'Ed']) await join(name);
    const character = page.getByLabel('Character for Ann', { exact: true });
    const draw = page.getByRole('button', { name: 'Draw from the bag', exact: true });
    await expect(character.locator('option[value="sailor"]')).toHaveCount(1);
    await draw.click();
    await expect(character).not.toHaveValue('');

    await changeScript('sects-and-violets');
    await expect(page.getByText('5 / 5 seated', { exact: true })).toBeVisible();
    await expect(character).toHaveValue('');
    await expect(character.locator('option[value="clockmaker"]')).toHaveCount(1);
    await expect(character.locator('option[value="sailor"]')).toHaveCount(0);

    await draw.click();
    await expect(character).not.toHaveValue('');
    await page.getByRole('button', { name: 'Start the game', exact: true }).click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(phonePage.getByRole('button', { name: 'Tap to reveal', exact: true })).toBeVisible();
    await expect(script).toHaveCount(0);
    for (const [index, phone] of phones.entries()) {
      const response = await phone.request.get(`/api/games/${game.gameId}/me`);
      expect(response.ok()).toBe(true);
      expect(await response.json()).toMatchObject({ seatNumber: index + 1, table: { scriptId: 'sects-and-violets' } });
    }
  } finally {
    await Promise.all([...phones, storyteller].map(context => context.close()));
  }
});
