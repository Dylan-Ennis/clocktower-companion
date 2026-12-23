import { expect, test, type BrowserContext } from '@playwright/test';

const seats = [
  { player: 'Ann', characterId: 'chef' },
  { player: 'Bo', characterId: 'empath' },
  { player: 'Cy', characterId: 'monk' },
  { player: 'Di', characterId: 'poisoner' },
  { player: 'Ed', characterId: 'imp' },
];

test('the Storyteller can deal a saved setup to numbered seats before anyone joins', async ({ browser }) => {
  const storyteller = await browser.newContext({ viewport: { width: 420, height: 920 } });
  const phones: BrowserContext[] = [];
  try {
    const response = await storyteller.request.post('/api/groups', { data: { name: `Numbered setup ${Date.now()}` } });
    const group = await response.json();
    const game = await (await storyteller.request.post('/api/games', {
      data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true },
    })).json();
    const page = await storyteller.newPage();
    await page.goto(`/st/${game.gameId}`);
    await expect(page.getByText('0 / 5 seated', { exact: true })).toBeVisible();
    const start = page.getByRole('button', { name: 'Start the game', exact: true });
    await expect(start).toBeDisabled();

    await page.getByRole('button', { name: 'Draw from the bag', exact: true }).click();
    const selector = (index: number) => page.getByLabel(`Character for seat ${index + 1}`, { exact: true });
    for (const [index, seat] of seats.entries()) {
      await expect(selector(index)).not.toHaveValue('');
      await selector(index).selectOption(seat.characterId);
    }
    const saved = page.getByText('Character setup saved', { exact: true });
    await expect(saved).toBeVisible();

    const savePath = '**/st/setup-draft';
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(savePath, async route => {
      if (route.request().postDataJSON().characterIds[0] === 'washerwoman') await held;
      await route.continue();
    });
    try {
      const saving = page.waitForRequest(savePath);
      await selector(0).selectOption('washerwoman');
      await saving;
      await selector(0).selectOption('chef');
      await expect(page.getByText('Saving character setup…', { exact: true })).toBeVisible();
    } finally {
      release();
      await page.unrouteAll({ behavior: 'wait' });
    }
    await expect(saved).toBeVisible();
    await page.reload();
    for (const [index, seat] of seats.entries()) await expect(selector(index)).toHaveValue(seat.characterId);

    async function join(player: string) {
      const phone = await browser.newContext();
      phones.push(phone);
      const joined = await phone.request.post('/api/join', { data: { roomCode: game.roomCode, player: { newName: player } } });
      expect(joined.ok()).toBe(true);
      return phone;
    }

    const annPhone = await join('Ann');
    const ann = await annPhone.newPage();
    await ann.goto(`/play/${game.gameId}`);
    await expect(ann.getByRole('heading', { name: "You're in the circle" })).toBeVisible();
    const moveAnn = page.getByLabel('Move Ann to seat', { exact: true });
    await expect(moveAnn).toHaveValue('1');
    await moveAnn.selectOption('5');
    await expect(ann.getByText('Seat 5 · waiting for the Storyteller to begin.')).toBeVisible();
    await expect(page.getByLabel('Character for Ann', { exact: true })).toHaveValue('imp');

    const boPhone = await join('Bo');
    const moveBo = page.getByLabel('Move Bo to seat', { exact: true });
    await expect(moveBo).toHaveValue('1');
    await moveAnn.selectOption('1');
    await expect(moveBo).toHaveValue('5');
    await expect(ann.getByText('Seat 1 · waiting for the Storyteller to begin.')).toBeVisible();
    for (const name of ['Cy', 'Di', 'Ed']) await join(name);
    for (const [index, name] of ['Ann', 'Cy', 'Di', 'Ed', 'Bo'].entries()) {
      await expect(page.getByLabel(`Character for ${name}`, { exact: true })).toHaveValue(seats[index].characterId);
    }

    await start.click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(ann.getByRole('button', { name: 'Tap to reveal', exact: true })).toBeVisible();
    const revealPath = `/api/games/${game.gameId}/reveal`;
    expect(await (await annPhone.request.post(revealPath)).json()).toMatchObject({ card: { characterName: 'Chef' } });
    expect(await (await boPhone.request.post(revealPath)).json()).toMatchObject({ card: { characterName: 'Imp' } });
  } finally {
    await Promise.all([...phones, storyteller].map(context => context.close()));
  }
});
