import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { StView } from '../src/server/stView';
import { understandAllByApi } from './night';

test.use({ actionTimeout: 25000 });

const CAST = [
  { name: 'Ada', id: 'clockmaker' }, { name: 'Basil', id: 'savant' }, { name: 'Cora', id: 'artist' }, { name: 'Devin', id: 'oracle' },
  { name: 'Ember', id: 'flowergirl' }, { name: 'Finch', id: 'towncrier' }, { name: 'Gale', id: 'mutant' },
  { name: 'Hollis', id: 'eviltwin' }, { name: 'Indra', id: 'witch' }, { name: 'Jules', id: 'fanggu' },
];
const yes = (page: Page) => page.getByRole('alertdialog').getByRole('button', { name: 'Yes', exact: true }).click();

test('the Storyteller overrides life, role and twins, and only the Storyteller can', async ({ browser, page }, info) => {
  test.setTimeout(180_000);
  const contexts: BrowserContext[] = [];
  try {
    const { groupCode } = await (await page.request.post('/api/groups', { data: { name: 'Overrides' } })).json();
    const { gameId, roomCode } = await (await page.request.post('/api/games', { data: {
      groupCode, scriptId: 'sects-and-violets', playerCount: CAST.length, storyteller: { newName: 'Storyteller' }, isPractice: true,
    } })).json();
    const api = '/api/games/' + gameId;
    for (const { name } of CAST) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(context);
      await expect(await context.request.post('/api/join', { data: { roomCode, player: { newName: name } } })).toBeOK();
    }
    const st = async (path: string, data: object = {}) => expect(await page.request.post(api + '/st/' + path, { data })).toBeOK();
    const view = async () => await (await page.request.get(api + '/st')).json() as StView;
    const { seats } = await view();
    const seatOf = (name: string) => seats.find(s => s.displayName === name)!.id;
    const readCards = () => Promise.all(contexts.map(async c => {
      while ((await (await c.request.post(api + '/reveal')).json()).card);
    }));
    const isDead = async (name: string) => (await view()).seats.find(s => s.displayName === name)!.isAlive === false;

    // Before the start: one player is set to dead and brought back.
    await page.goto('/st/' + gameId);
    await page.getByText('Override: dead or alive').click();
    await page.getByRole('button', { name: 'Set Ada to dead' }).click();
    await yes(page);
    await expect.poll(() => isDead('Ada')).toBe(true);
    await page.getByRole('button', { name: 'Bring Ada back to life' }).click();
    await yes(page);
    await expect.poll(() => isDead('Ada')).toBe(false);

    await st('setup', {
      assignments: seats.map((seat, i) => ({ seatId: seat.id, characterId: CAST[i].id })), bluffs: ['sage', 'juggler', 'seamstress'], drunkShownCharacterId: null, redHerringSeatId: null,
    });
    await st('start');
    await readCards();
    await st('dusk');

    // At night a phone shows an override without waiting for dawn.
    const phone = await contexts[0].newPage();
    await phone.goto('/play/' + gameId);
    const open = async (name: string) => {
      await page.getByRole('button', { name: `Override ${name}`, exact: true }).click();
      return page.getByRole('region', { name: `Override ${name}` });
    };
    const ada = await open('Ada');
    await ada.getByRole('button', { name: 'Set to dead' }).click();
    await yes(page);
    await expect(ada.getByRole('button', { name: 'Bring back to life' })).toBeVisible();
    const adaLife = async () => (await (await contexts[0].request.get(api + '/me')).json()).life?.dead;
    await expect.poll(adaLife).toBe(true);
    await phone.waitForTimeout(3500);
    await phone.screenshot({ path: info.outputPath('1-phone-dead.png') });
    await ada.getByRole('button', { name: 'Bring back to life' }).click();
    await yes(page);
    await expect.poll(adaLife).toBe(false);
    await ada.getByLabel('Poisoned').click();
    await expect(ada.getByLabel('Poisoned')).toBeChecked();
    await ada.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('2-override.png'), fullPage: true });
    await page.getByRole('button', { name: 'Override Ada', exact: true }).click();

    // Night 1 ends with Basil as the good twin. By day the pair moves to Cora, and Devin gets another role.
    const pick = page.getByRole('listitem').filter({ hasText: 'Evil Twin · Hollis' });
    await pick.getByLabel('Good twin').selectOption({ label: 'Basil' });
    await pick.getByRole('button', { name: 'Confirm', exact: true }).click();
    const grimoire = page.getByLabel('Grimoire and players');
    await expect(grimoire.getByText('Good twin · paired with Hollis')).toBeVisible();
    await understandAllByApi(page.request, api);
    await st('dawn');
    await readCards();
    // The screen has to show the day first: an override made on an old phase is refused.
    await expect(page.getByText(/Twins: Hollis \(Evil Twin\) and Basil\./)).toBeVisible();
    const hollis = await open('Hollis');
    await expect(hollis.getByLabel('Twin', { exact: true })).toHaveValue(seatOf('Basil'));
    await hollis.getByLabel('Twin', { exact: true }).selectOption({ label: 'Cora' });
    await hollis.getByRole('button', { name: 'Save twin' }).click();
    await yes(page);
    await expect(page.getByText(/Twins: Hollis \(Evil Twin\) and Cora\./)).toBeVisible();
    await expect(grimoire.getByText('Was the good twin · with Hollis')).toBeVisible();
    const devin = await open('Devin');
    await devin.getByLabel('Role', { exact: true }).selectOption({ label: 'Sage' });
    await devin.getByRole('button', { name: 'Save role' }).click();
    await yes(page);
    await expect.poll(async () => (await view()).seats.find(s => s.displayName === 'Devin')!.currentCharacterId).toBe('sage');
    await page.screenshot({ path: info.outputPath('3-day.png'), fullPage: true });
    const reveal = async (i: number) => JSON.stringify((await (await contexts[i].request.post(api + '/reveal')).json()).card);
    expect(await reveal(3)).toContain('You are now the Sage. You are good.');
    expect(await reveal(2)).toContain('You are the good twin');
    expect(await reveal(1)).toContain('no longer have a twin');
    expect(await reveal(4)).toBe('null');

    // No player can do it, and no player page shows the control.
    const phase = (await view()).game.currentPhase;
    const refused = await contexts[0].request.post(api + '/st/override', { data: { kind: 'life', seatId: seatOf('Jules'), alive: false, phase } });
    expect(refused.status()).toBe(403);
    expect(await isDead('Jules')).toBe(false);
    await expect(phone.getByText(/override/i)).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map(c => c.close()));
  }
});
