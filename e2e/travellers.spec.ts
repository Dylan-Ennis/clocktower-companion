import { expect, test } from '@playwright/test';
import type { StView } from '../src/server/stView';

test('the Storyteller seats and removes a Traveller during a running game', async ({ browser, page }) => {
  const group = await page.request.post('/api/groups', { data: { name: 'Travellers browser check' } });
  await expect(group).toBeOK();
  const { groupCode } = await group.json();
  const created = await page.request.post('/api/games', {
    data: { groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true },
  });
  await expect(created).toBeOK();
  const { gameId, roomCode } = await created.json();
  const api = `/api/games/${gameId}/st`;
  const cast = ['chef', 'empath', 'monk', 'poisoner', 'imp'];
  const regular = await browser.newContext();
  for (const [index] of cast.entries()) {
    const requester = cast[index] === 'poisoner' ? regular.request : page.request;
    await expect(await requester.post('/api/join', { data: { roomCode, player: { newName: `P${index + 1}` } } })).toBeOK();
  }
  const view = await page.request.get(api);
  await expect(view).toBeOK();
  const { seats } = await view.json() as StView;
  await expect(await page.request.post(api + '/setup', { data: {
    assignments: seats.map((seat, index) => ({ seatId: seat.id, characterId: cast[index] })),
    bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null,
  } })).toBeOK();
  for (const action of ['start', 'dusk']) {
    await expect(await page.request.post(api + '/' + action, { data: {} })).toBeOK();
  }

  const visitor = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const poisoner = await regular.newPage();
    await poisoner.goto(`/play/${gameId}`);
    const poisonerTap = poisoner.getByRole('button', { name: 'Tap to reveal', exact: true });
    await poisonerTap.click();
    await expect(poisoner.getByText('Poisoner', { exact: true })).toBeVisible();
    await poisoner.getByRole('button', { name: /^Got it/ }).click();
    await poisonerTap.click();
    const poisonTargets = poisoner.getByRole('list', { name: 'Players', exact: true });
    await expect(poisonTargets).toBeVisible();

    await page.goto(`/st/${gameId}`);
    await page.getByText('Add a Traveller', { exact: true }).click();
    await page.getByLabel('Player name', { exact: true }).fill('Nora');
    await page.getByLabel('Traveller role', { exact: true }).fill('Wayfarer');
    await page.getByLabel('Private alignment', { exact: true }).selectOption('evil');
    await page.getByRole('button', { name: 'Add Traveller', exact: true }).click();
    const remove = page.getByRole('button', { name: 'Remove Nora', exact: true });
    await expect(remove).toBeVisible();
    await expect(page.getByText('5 / 5 seated · 1 Traveller')).toBeVisible();
    const noraAsTarget = poisonTargets.getByRole('button', { name: /Nora/ });
    await noraAsTarget.click();
    const confirmPoison = poisoner.getByRole('button', { name: 'Confirm', exact: true });
    await expect(confirmPoison).toBeEnabled();

    const phone = await visitor.newPage();
    await phone.goto(`/join?code=${roomCode}`);
    await phone.getByRole('button', { name: 'Continue', exact: true }).click();
    await phone.getByLabel('Your name', { exact: true }).fill('Nora');
    await phone.getByRole('button', { name: /Nora.*That.s me/ }).click();
    await phone.getByRole('button', { name: 'Tap to reveal', exact: true }).click();
    await expect(phone.getByText('Wayfarer', { exact: true })).toBeVisible();
    const alignment = phone.getByText('You are Evil. The Demon is P5.', { exact: true });
    await expect(alignment).toBeVisible();
    await expect(alignment).toHaveClass(/\bborder-blood-bright\/40\b/);
    await phone.getByRole('button', { name: /^Got it/ }).click();

    const table = await visitor.newPage();
    await table.goto(`/table/${roomCode}`);
    const publicTraveller = table.getByRole('list', { name: 'Travellers at the table' }).getByText('Nora · Wayfarer', { exact: true });
    await expect(publicTraveller).toBeVisible();
    await expect(table.getByText('You are Evil.', { exact: false })).toHaveCount(0);

    await remove.click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Yes', exact: true }).click();
    await expect(remove).toHaveCount(0);
    await expect(publicTraveller).toHaveCount(0);
    await expect(noraAsTarget).toHaveCount(0);
    await expect(confirmPoison).toBeDisabled();
    await expect(phone.getByText("This phone isn't seated in that game.", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([regular.close(), visitor.close()]);
  }
});
