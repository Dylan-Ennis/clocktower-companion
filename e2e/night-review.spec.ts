import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { StView } from '../src/server/stView';
import { understandAll } from './night';

test.use({ actionTimeout: 25000 });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function confirm(page: Page, name: string) {
  await button(page, name).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes', exact: true }).click();
}

/** A started game on its first night, with a phone for each player. */
async function play(page: Page, browser: Browser, contexts: BrowserContext[], scriptId: string, cast: string[]) {
  const names = ['Ada', 'Basil', 'Cora', 'Devin', 'Ember', 'Finch', 'Gray', 'Hazel'].slice(0, cast.length);
  const { groupCode } = await (await page.request.post('/api/groups', { data: { name: `Review ${scriptId}` } })).json();
  const created = await page.request.post('/api/games', { data: { groupCode, scriptId, playerCount: cast.length, storyteller: { newName: 'Teller' }, isPractice: true } });
  await expect(created).toBeOK();
  const { gameId, roomCode } = await created.json();
  const api = '/api/games/' + gameId;
  for (const name of names) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    contexts.push(context);
    await expect(await context.request.post('/api/join', { data: { roomCode, player: { newName: name } } })).toBeOK();
  }
  const { seats } = await (await page.request.get(api + '/st')).json() as StView;
  await expect(await page.request.post(api + '/st/setup', { data: {
    assignments: seats.map((seat, i) => ({ seatId: seat.id, characterId: cast[i] })), bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null,
  } })).toBeOK();
  await expect(await page.request.post(api + '/st/start', { data: {} })).toBeOK();
  for (const context of contexts) await expect(await context.request.post(api + '/reveal')).toBeOK();
  await expect(await page.request.post(api + '/st/dusk')).toBeOK();
  await page.goto('/st/' + gameId);
  const choose = async (player: string, target: string) => {
    const phone = await contexts[names.indexOf(player)].newPage();
    await phone.goto('/play/' + gameId);
    await button(phone, 'Tap to reveal').click();
    await phone.getByRole('list', { name: 'Players' }).getByRole('button', { name: new RegExp(`\\b${target}\\b`) }).click();
    await button(phone, 'Confirm').click();
  };
  const row = (text: string) => page.getByRole('listitem').filter({ hasText: text });
  return { api, choose, row };
}

test('a poisoned Chef beside a Recluse: the Storyteller sees why, sends what they like, and must read it first', async ({ page, browser }, info) => {
  const contexts: BrowserContext[] = [];
  try {
    const { api, choose, row } = await play(page, browser, contexts, 'trouble-brewing', ['imp', 'investigator', 'virgin', 'poisoner', 'recluse', 'chef']);
    await choose('Devin', 'Finch');
    const chef = row('Chef · Finch');
    await expect(chef).toContainText('Finch is poisoned by the Poisoner (Devin).');
    await expect(chef).toContainText('Ember is the Recluse, who can count as evil.');
    await expect(row('Poisoner · Devin')).toContainText('Finch is poisoned until dusk tomorrow');
    await expect(page.getByLabel('Grimoire and players').getByText('Poisoned · Poisoner')).toBeVisible();
    await expect(button(page, 'Dawn')).toBeDisabled();
    expect((await page.request.post(api + '/st/dawn')).ok()).toBe(false);
    await page.screenshot({ path: info.outputPath('chef.png'), fullPage: true });
    await understandAll(page);
    await page.screenshot({ path: info.outputPath('chef-read.png'), fullPage: true });
    await confirm(page, 'Dawn');
    await expect(page.getByRole('heading', { name: 'Day 1', exact: true }).first()).toBeVisible();
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test('a Vortox night: false info is marked, and an understood kill does not happen', async ({ page, browser }, info) => {
  const contexts: BrowserContext[] = [];
  try {
    const { api, choose, row } = await play(page, browser, contexts, 'sects-and-violets', ['clockmaker', 'oracle', 'sage', 'mutant', 'witch', 'vortox']);
    await expect(row('Clockmaker · Ada')).toContainText('Ada must get false info: the Vortox (Finch) is in play.');
    await choose('Ember', 'Ada');
    await expect(row('Witch · Ember')).toContainText('If Ada nominates tomorrow, they die.');
    await page.screenshot({ path: info.outputPath('vortox-1.png'), fullPage: true });
    await understandAll(page);
    await confirm(page, 'Dawn');
    await expect(page.getByRole('heading', { name: 'Day 1', exact: true }).first()).toBeVisible();
    for (const context of contexts) await context.request.post(api + '/reveal');
    await expect(await page.request.post(api + '/st/dusk')).toBeOK();
    await expect(page.getByRole('heading', { name: 'Night 2', exact: true }).first()).toBeVisible();
    await choose('Finch', 'Basil');
    const kill = row('Vortox · Finch');
    await expect(kill).toContainText('Basil dies.');
    await expect(kill).toContainText('If nobody is executed tomorrow, evil wins.');
    await page.screenshot({ path: info.outputPath('vortox-2.png'), fullPage: true });
    await understandAll(page);
    await expect(kill).toContainText('Not confirmed, so nothing happens at dawn.');
    await confirm(page, 'Dawn');
    await expect(page.getByRole('heading', { name: 'Day 2', exact: true }).first()).toBeVisible();
    const { seats } = await (await page.request.get(api + '/st')).json() as StView;
    expect(seats.every(s => s.isAlive)).toBe(true);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
