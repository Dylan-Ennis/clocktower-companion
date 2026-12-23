import { expect, test, type Page } from '@playwright/test';

const GAME = '00000000-0000-4000-8000-000000000001';
function phone(phase = 'D1', dead = false) {
  return { screen: 'waiting', channelKey: '', displayName: 'Ann', life: { dead: false, ghostVoteUsed: false }, phase, seatNumber: 1,
    table: { scriptId: 'trouble-brewing', roomCode: 'ABCD', status: 'in_progress', phase, seats: [
      { seatNumber: 1, name: 'Ann', dead: false, ghostVoteUsed: false },
      { seatNumber: 2, name: 'Bo', dead, ghostVoteUsed: false },
    ], timer: null, now: new Date().toISOString(), winningTeam: null, online: null } };
}
async function stroke(page: Page) {
  const surface = page.locator('[data-drawing-surface]');
  await surface.scrollIntoViewIfNeeded();
  const box = (await surface.boundingBox())!;
  await page.mouse.move(box.x + box.width * .4, box.y + box.height * .4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .6, { steps: 8 });
  await page.mouse.up();
}
async function stored(page: Page) {
  return page.evaluate(() => new Promise<unknown>((resolve, reject) => {
    const request = indexedDB.open('cc_drawings', 1);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('active');
      const get = tx.objectStore('active').get('game');
      get.onsuccess = () => resolve(get.result ?? null);
      tx.oncomplete = () => db.close();
    };
    request.onerror = () => reject(request.error);
  }));
}

test('private drawing tools, reload, daily snapshots, carry-forward and cleanup', async ({ page, browser }) => {
  let view: object = phone();
  await page.route('**/api/games/*/me', r => r.fulfill({ json: view }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/play/${GAME}`);
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  await stroke(page);
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Eraser', exact: true }).click();
  const eraseBox = (await page.locator('[data-drawing-surface]').boundingBox())!;
  await page.mouse.click(eraseBox.x + eraseBox.width / 2, eraseBox.y + eraseBox.height / 2);
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Blue pen' }).click();
  await page.getByRole('button', { name: 'Thin', exact: true }).click();
  await stroke(page);
  await expect(page.locator('[data-drawing-stroke]').last()).toHaveAttribute('stroke', '#60a5fa');
  await expect(page.locator('[data-drawing-stroke]').last()).toHaveAttribute('stroke-width', '3');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.screenshot({ path: 'test-results/table-drawing-phone.png', fullPage: true });
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);
  await expect.poll(() => stored(page)).not.toBeNull();
  await page.reload();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('[data-drawing-stroke]')).toHaveAttribute('d', /^M/);

  const other = await browser.newContext();
  const second = await other.newPage();
  await second.route('**/api/games/*/me', r => r.fulfill({ json: phone() }));
  await second.goto(`/play/${GAME}`);
  await second.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(second.locator('[data-drawing-stroke]')).toHaveCount(0);
  await other.close();

  // Archive with Table closed; a future day must not rewrite its table facts.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  view = phone('N2');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Night 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Draw', exact: true })).toBeDisabled();
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);
  view = phone('D2', true);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('button', { name: 'Draw', exact: true })).toBeEnabled();
  await expect(page.locator('[data-seat="2"]')).toHaveAttribute('data-dead', 'true');
  await page.getByLabel('Drawing day').selectOption('D1');
  await expect(page.locator('[data-seat="2"]')).toHaveAttribute('data-dead', 'false');
  await expect(page.getByRole('button', { name: 'Draw', exact: true })).toBeDisabled();
  await page.getByLabel('Drawing day').selectOption('latest');
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(0);
  await page.getByLabel('Drawing day').selectOption('D1');
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);

  view = { screen: 'ended', channelKey: '', displayName: 'Ann', winningTeam: 'good', nextRoomCode: null };
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Game over', { exact: true })).toBeVisible();
  await expect.poll(() => stored(page)).toBeNull();
});

for (const failure of ['blocked', 'full']) test(`storage ${failure} keeps drawing usable with an honest warning`, async ({ page }) => {
  await page.addInitScript(mode => {
    if (mode === 'blocked') Object.defineProperty(window, 'indexedDB', { get() { throw new Error('blocked'); } });
    else IDBObjectStore.prototype.put = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  }, failure);
  await page.route('**/api/games/*/me', r => r.fulfill({ json: phone() }));
  await page.goto(`/play/${GAME}`);
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'could not be saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  await stroke(page);
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);
});

test('touch input draws a dot and canceled gestures do not save', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.route('**/api/games/*/me', r => r.fulfill({ json: phone() }));
  await page.goto(`/play/${GAME}`);
  await page.getByRole('button', { name: 'Table', exact: true }).tap();
  await page.getByRole('button', { name: 'Draw', exact: true }).tap();
  const surface = page.locator('[data-drawing-surface]');
  await surface.scrollIntoViewIfNeeded();
  const box = (await surface.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await surface.dispatchEvent('pointercancel', { pointerId: 1 });
  await page.mouse.up();
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);
  await context.close();
});

test('entering another game removes the previous book', async ({ page }) => {
  await page.route('**/api/games/*/me', r => r.fulfill({ json: phone() }));
  await page.goto(`/play/${GAME}`);
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  await stroke(page);
  await expect.poll(async () => JSON.stringify(await stored(page))).toContain('points');
  const next = '00000000-0000-4000-8000-000000000002';
  await page.goto(`/play/${next}`);
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(0);
  await expect.poll(async () => JSON.stringify(await stored(page))).toContain(next);
  expect(JSON.stringify(await stored(page))).not.toContain(GAME);
});

test('a private prompt takes priority over an open drawing pad', async ({ page }) => {
  let view: object = phone();
  await page.route('**/api/games/*/me', r => r.fulfill({ json: view }));
  await page.goto(`/play/${GAME}`);
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  await stroke(page);
  view = { ...phone('N2'), screen: 'prompt_ready' };
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('button', { name: 'Tap to reveal' })).toBeVisible();
  await expect(page.locator('[data-drawing-surface]')).toHaveCount(0);
  view = phone('N2');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.locator('[data-drawing-stroke]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Draw', exact: true })).toBeDisabled();
});
