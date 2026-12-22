import { expect, test } from '@playwright/test';
import type { StView } from '../src/server/stView';

test('Mathematician fits inside the role reveal on a narrow phone', async ({ browser, request }) => {
  const group = await request.post('/api/groups', { data: { name: 'Role reveal layout' } });
  await expect(group).toBeOK();
  const { groupCode } = await group.json();
  const created = await request.post('/api/games', {
    data: { groupCode, scriptId: 'sects-and-violets', playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true },
  });
  await expect(created).toBeOK();
  const { gameId, roomCode } = await created.json();

  const phone = await browser.newContext({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
  try {
    await expect(await phone.request.post('/api/join', {
      data: { roomCode, player: { newName: 'Ada' } },
    })).toBeOK();
    for (const name of ['Basil', 'Cora', 'Devin', 'Ember']) {
      await expect(await request.post('/api/join', { data: { roomCode, player: { newName: name } } })).toBeOK();
    }

    const api = `/api/games/${gameId}/st`;
    const view = await request.get(api);
    await expect(view).toBeOK();
    const { seats } = await view.json() as StView;
    const characters = ['mathematician', 'clockmaker', 'dreamer', 'witch', 'vortox'];
    await expect(await request.post(api + '/setup', { data: {
      assignments: seats.map((seat, index) => ({ seatId: seat.id, characterId: characters[index] })),
      bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null,
    } })).toBeOK();
    await expect(await request.post(api + '/start', { data: {} })).toBeOK();

    const page = await phone.newPage();
    await page.goto(`/play/${gameId}`);
    await page.getByRole('button', { name: 'Tap to reveal', exact: true }).click();
    const title = page.getByText('Mathematician', { exact: true });
    await expect(title).toBeVisible();
    await page.evaluate(async () => { await document.fonts.ready; });

    for (const fontSize of ['100%', '200%']) {
      await page.addStyleTag({ content: `html { font-size: ${fontSize}; }` });
      const bounds = await title.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const text = range.getBoundingClientRect();
        const token = element.parentElement!.getBoundingClientRect();
        return { textLeft: text.left, textRight: text.right, tokenLeft: token.left, tokenRight: token.right, screenWidth: window.innerWidth };
      });
      expect(bounds.textLeft).toBeGreaterThanOrEqual(Math.max(0, bounds.tokenLeft + 4));
      expect(bounds.textRight).toBeLessThanOrEqual(Math.min(bounds.screenWidth, bounds.tokenRight - 4));
    }
  } finally {
    await phone.close();
  }
});
