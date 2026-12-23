import { devices, expect, test, type BrowserContext } from '@playwright/test';

test('a mixed Custom script stays with the lobby and drives the player reference and Traveller picker', async ({ browser }) => {
  const storyteller = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const phones: BrowserContext[] = [];
  try {
    const groupResponse = await storyteller.request.post('/api/groups', { data: { name: `Custom lobby ${Date.now()}` } });
    expect(groupResponse.ok()).toBe(true);
    const group = await groupResponse.json();
    await storyteller.addInitScript(saved => {
      localStorage.setItem('cc_st_group', JSON.stringify(saved));
    }, { groupCode: group.groupCode, name: group.name });

    const page = await storyteller.newPage();
    await page.goto('/st');
    await page.getByLabel('Script', { exact: true }).selectOption('custom');
    const customRoles = page.getByRole('group', { name: 'Custom script roles' });
    expect((await page.getByRole('main').boundingBox())!.width).toBeGreaterThan(1200);
    const [rolePicker, nameField] = await Promise.all([
      customRoles.boundingBox(),
      page.getByLabel('Your name (Storyteller)', { exact: true }).boundingBox(),
    ]);
    expect(nameField!.x).toBeGreaterThan(rolePicker!.x + rolePicker!.width);
    await expect(customRoles.getByRole('checkbox', { name: 'Vortox', exact: true })).toHaveCount(1);
    await expect(customRoles.getByRole('region', { name: 'Travellers', exact: true }).getByRole('checkbox')).toHaveCount(15);

    const names = ['Sailor', 'Artist', 'Empath', 'Poisoner', 'Pukka', 'Barista', 'Gunslinger'];
    const find = customRoles.getByRole('searchbox', { name: 'Find a character' });
    for (const name of names) {
      await find.fill(name);
      await customRoles.getByRole('checkbox', { name, exact: true }).check();
    }
    const fewerPlayers = page.getByRole('button', { name: 'Fewer players' });
    await fewerPlayers.click();
    await fewerPlayers.click();
    await page.getByLabel('Your name (Storyteller)', { exact: true }).fill('Storyteller');
    const created = page.waitForResponse(response => response.url().endsWith('/api/games') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Create game', exact: true }).click();
    const createdResponse = await created;
    expect(createdResponse.ok()).toBe(true);
    const { gameId, roomCode } = await createdResponse.json();
    await expect(page.getByLabel('Game script', { exact: true })).toHaveValue('custom');

    for (const name of ['Ann', 'Bo', 'Cy', 'Di', 'Ed']) {
      const phone = await browser.newContext(devices['Pixel 7']);
      phones.push(phone);
      const joined = await phone.request.post('/api/join', { data: { roomCode, player: { newName: name } } });
      expect(joined.ok()).toBe(true);
    }

    // Editing the roster keeps the existing room and every seat. A reload restores the selection.
    await customRoles.getByRole('checkbox', { name: 'Judge', exact: true }).check();
    await page.getByRole('button', { name: 'Save roles', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save roles', exact: true })).toBeDisabled();
    await page.reload();
    await expect(page.getByText('5 / 5 seated', { exact: true })).toBeVisible();
    await expect(customRoles.getByRole('checkbox', { name: 'Judge', exact: true })).toBeChecked();
    await expect(page.getByText(roomCode, { exact: true }).first()).toBeVisible();
    const [scriptPanel, setupPanel] = await Promise.all([
      page.getByText('Game script', { exact: true }).locator('xpath=ancestor::section[1]').boundingBox(),
      page.getByRole('heading', { name: 'Setup', exact: true }).locator('xpath=ancestor::section[1]').boundingBox(),
    ]);
    expect(setupPanel!.x).toBeGreaterThan(scriptPanel!.x + scriptPanel!.width);
    expect(Math.abs(setupPanel!.y - scriptPanel!.y)).toBeLessThan(2);
    const seat = page.getByLabel('Character for Ann', { exact: true });
    await expect(seat.locator('option')).toHaveCount(6);
    await expect(seat.locator('option[value="artist"]')).toHaveCount(1);
    await expect(seat.locator('option[value="washerwoman"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Draw from the bag', exact: true }).click();
    await expect(seat).not.toHaveValue('');
    await page.getByRole('button', { name: 'Start the game', exact: true }).click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    const phase = page.getByRole('heading', { name: 'Night 1', exact: true });
    const grimoire = page.getByRole('heading', { name: 'Grimoire', exact: true });
    await expect(phase).toBeVisible();
    await expect(grimoire).toBeVisible();
    const [phaseDesktop, grimoireDesktop] = await Promise.all([
      phase.locator('xpath=ancestor::section[1]').boundingBox(),
      grimoire.locator('xpath=ancestor::section[1]').boundingBox(),
    ]);
    expect(grimoireDesktop!.x).toBeGreaterThan(phaseDesktop!.x + phaseDesktop!.width);
    expect(grimoireDesktop!.y).toBeLessThan(phaseDesktop!.y + 40);

    await page.setViewportSize({ width: 390, height: 844 });
    const [phaseMobile, grimoireMobile] = await Promise.all([phase.boundingBox(), grimoire.boundingBox()]);
    expect(Math.abs(grimoireMobile!.x - phaseMobile!.x)).toBeLessThan(2);
    expect(grimoireMobile!.y).toBeGreaterThan(phaseMobile!.y + phaseMobile!.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1366, height: 768 });

    const player = await phones[0].newPage();
    await player.goto(`/play/${gameId}`);
    await player.getByRole('button', { name: 'Tap to reveal', exact: true }).click();
    await player.getByRole('button', { name: /Got it/ }).click();
    await player.getByRole('button', { name: 'Characters', exact: true }).click();
    await expect(player.getByRole('heading', { name: 'Custom', exact: true })).toBeVisible();
    await expect(player.getByRole('listitem')).toHaveCount(8);
    for (const name of [...names, 'Judge']) {
      await expect(player.getByRole('heading', { name, exact: true })).toBeVisible();
    }
    const barista = player.getByRole('listitem').filter({ has: player.getByRole('heading', { name: 'Barista', exact: true }) });
    await expect(barista.locator('img')).toHaveAttribute('src', /\/snv\/barista\.webp$/);
    const artist = player.getByRole('listitem').filter({ has: player.getByRole('heading', { name: 'Artist', exact: true }) });
    await expect(artist.locator('img')).toHaveAttribute('src', '/role-icons/sects-and-violets.svg#artist');
    await expect(artist.locator('p')).toContainText('question');

    await page.getByText('Add a Traveller', { exact: true }).click();
    const traveller = page.getByLabel('Traveller', { exact: true });
    await expect(traveller.locator('option')).toHaveCount(4);
    await expect(traveller.locator('option[value="thief"]')).toHaveCount(0);
    await traveller.selectOption('barista');
    await page.getByLabel('Player name', { exact: true }).fill('Fay');
    await page.getByRole('button', { name: 'Add Traveller', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Players in the game' }).getByText('Barista · Good')).toBeVisible();
  } finally {
    await Promise.all([storyteller, ...phones].map(context => context.close()));
  }
});
