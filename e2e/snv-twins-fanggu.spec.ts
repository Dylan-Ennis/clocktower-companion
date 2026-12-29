import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { StView } from '../src/server/stView';
import { understandAll } from './night';

test.use({ actionTimeout: 25000 });

const CAST = [
  { name: 'Ada', id: 'clockmaker' },
  { name: 'Basil', id: 'eviltwin' },
  { name: 'Cora', id: 'artist' },
  { name: 'Devin', id: 'mutant' },
  { name: 'Ember', id: 'barber' },
  { name: 'Finch', id: 'fanggu' },
];

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function confirm(page: Page, name: string) {
  await button(page, name).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes', exact: true }).click();
}

test('both twins learn each other at dawn, and the Fang Gu passes itself on to an Outsider', async ({ browser, page }, info) => {
  const contexts: BrowserContext[] = [];
  try {
    const { groupCode } = await (await page.request.post('/api/groups', { data: { name: 'Twins and Fang Gu' } })).json();
    const { gameId, roomCode } = await (await page.request.post('/api/games', { data: {
      groupCode, scriptId: 'sects-and-violets', playerCount: CAST.length, storyteller: { newName: 'Storyteller' }, isPractice: true,
    } })).json();
    const api = '/api/games/' + gameId;
    for (const { name } of CAST) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(context);
      await expect(await context.request.post('/api/join', { data: { roomCode, player: { newName: name } } })).toBeOK();
    }
    const view = async () => await (await page.request.get(api + '/st')).json() as StView;
    const { seats } = await view();
    await expect(await page.request.post(api + '/st/setup', { data: {
      assignments: seats.map((seat, i) => ({ seatId: seat.id, characterId: CAST[i].id })), bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null,
    } })).toBeOK();
    await expect(await page.request.post(api + '/st/start', { data: {} })).toBeOK();
    for (const context of contexts) await expect(await context.request.post(api + '/reveal')).toBeOK();
    await expect(await page.request.post(api + '/st/dusk')).toBeOK();

    // Night 1: dawn is refused until the good twin is picked.
    await page.goto('/st/' + gameId);
    const twin = page.getByRole('listitem').filter({ hasText: 'Evil Twin · Basil' });
    await expect(twin.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled();
    await expect(button(page, 'Dawn')).toBeDisabled();
    await expect(page.getByText('Before dawn, read or confirm: Evil Twin (Basil).')).toBeVisible();
    expect((await page.request.post(api + '/st/dawn')).ok()).toBe(false);
    await page.screenshot({ path: info.outputPath('1-pick-twin.png'), fullPage: true });
    await twin.getByLabel('Good twin').selectOption({ label: 'Ada' });
    await twin.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(twin.getByRole('button', { name: 'Change', exact: true })).toBeVisible();
    await expect(twin).toContainText('Basil learns at dawn that Ada is the Clockmaker.');
    const grimoire = page.getByLabel('Grimoire and players');
    await expect(grimoire.getByText('Good twin · paired with Basil')).toBeVisible();
    await expect(button(page, 'Dawn')).toBeEnabled();
    await page.screenshot({ path: info.outputPath('2-picked.png'), fullPage: true });
    await understandAll(page);
    await confirm(page, 'Dawn');
    await expect(page.getByText(/If Ada is executed, evil wins\./)).toBeVisible();
    await page.screenshot({ path: info.outputPath('3-day-twins.png'), fullPage: true });

    const phone = async (i: number) => { const p = await contexts[i].newPage(); await p.goto('/play/' + gameId); return p; };
    const [good, evil, outsider] = [await phone(0), await phone(1), await phone(4)];
    await button(good, 'Tap to reveal').click();
    await expect(good.getByText('Basil is the Evil Twin. You are the good twin.')).toBeVisible();
    await good.screenshot({ path: info.outputPath('3-good-twin.png') });
    await button(evil, 'Tap to reveal').click();
    await expect(evil.getByText('Your good twin is Ada, the Clockmaker.')).toBeVisible();
    await button(outsider, 'Tap to reveal').click();
    await outsider.getByRole('button', { name: /^Got it/ }).click();

    // Night 2: the Fang Gu, who has read the dawn card, attacks the Barber.
    await expect(await contexts[5].request.post(api + '/reveal')).toBeOK();
    await confirm(page, 'Dusk: send prompts');
    const demon = await phone(5);
    await button(demon, 'Tap to reveal').click();
    await demon.getByRole('list', { name: 'Players' }).getByRole('button', { name: /\bEmber\b/ }).click();
    await button(demon, 'Confirm').click();
    const attack = page.getByRole('listitem').filter({ hasText: 'Fang Gu · Finch' });
    await expect(attack).toContainText('Finch dies.');
    await expect(attack).toContainText('Ember becomes the Fang Gu, on the evil team.');
    expect((await page.request.post(api + '/st/dawn')).ok()).toBe(false);
    await page.screenshot({ path: info.outputPath('4-jump.png'), fullPage: true });
    await attack.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(attack.getByRole('button', { name: 'Change', exact: true })).toBeVisible();
    await understandAll(page);
    await confirm(page, 'Dawn');
    await expect.poll(async () => (await view()).seats.map(s => [s.displayName, s.currentCharacterId, s.alignment, s.isAlive])).toEqual(expect.arrayContaining([
      ['Ember', 'fanggu', 'evil', true], ['Finch', 'fanggu', 'evil', false],
    ]));
    await button(outsider, 'Tap to reveal').click();
    await expect(outsider.getByText(/You are now the Fang Gu\. You are evil now\./)).toBeVisible();
    await outsider.screenshot({ path: info.outputPath('5-new-fang-gu.png') });
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
