import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import type { StView } from '../src/server/stView';
import { expectCharacterPdf } from './characterPdf';
import { understandAll } from './night';

test.use({ actionTimeout: 25000 });

const CAST = [
  { name: 'Ada', id: 'clockmaker', role: 'Clockmaker' },
  { name: 'Basil', id: 'dreamer', role: 'Dreamer' },
  { name: 'Cora', id: 'snakecharmer', role: 'Snake Charmer' },
  { name: 'Devin', id: 'artist', role: 'Artist' },
  { name: 'Ember', id: 'savant', role: 'Savant' },
  { name: 'Finch', id: 'witch', role: 'Witch' },
  { name: 'Gray', id: 'vortox', role: 'Vortox' },
];

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function confirm(page: Page, name: string) {
  await button(page, name).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes', exact: true }).click();
}

async function pickPlayer(phone: Page, name: string) {
  await button(phone, 'Tap to reveal').click();
  await phone.getByRole('list', { name: 'Players' }).getByRole('button', { name: new RegExp('\\b' + name + '\\b') }).click();
  await button(phone, 'Confirm').click();
}

test('a Custom Snake Charmer gives both phones new cards and retires the Imp’s old question', async ({ browser, page }) => {
  const roles = ['snakecharmer', 'imp', 'monk', 'artist', 'spy'];
  const group = await page.request.post('/api/groups', { data: { name: 'Custom role swap' } });
  await expect(group).toBeOK();
  const { groupCode } = await group.json();
  const created = await page.request.post('/api/games', { data: {
    groupCode, scriptId: 'custom', playerCount: roles.length, customRoleIds: roles,
    storyteller: { newName: 'Storyteller' }, isPractice: true,
  } });
  await expect(created).toBeOK();
  const { gameId, roomCode } = await created.json();
  const api = '/api/games/' + gameId;
  const contexts: BrowserContext[] = [];
  try {
    for (const name of ['Cora', 'Gray', 'Ada', 'Devin', 'Finch']) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(context);
      await expect(await context.request.post('/api/join', { data: { roomCode, player: { newName: name } } })).toBeOK();
    }
    const { seats } = await (await page.request.get(api + '/st')).json() as StView;
    await expect(await page.request.post(api + '/st/setup', { data: {
      assignments: seats.map((seat, i) => ({ seatId: seat.id, characterId: roles[i] })),
      bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null,
    } })).toBeOK();
    await expect(await page.request.post(api + '/st/start', { data: {} })).toBeOK();
    for (const context of contexts) await expect(await context.request.post(api + '/reveal')).toBeOK();
    await expect(await page.request.post(api + '/st/dusk')).toBeOK();
    const [charmer, imp] = await Promise.all(contexts.slice(0, 2).map(context => context.newPage()));
    await Promise.all([charmer, imp].map(phone => phone.goto('/play/' + gameId)));
    await button(imp, 'Tap to reveal').click();
    await expect(imp.getByText('Pick the player you suspect most', { exact: true })).toBeVisible();
    await pickPlayer(charmer, 'Gray');
    await button(charmer, 'Tap to reveal').click();
    await expect(charmer.getByText('Imp', { exact: true })).toBeVisible();
    await button(imp, 'Tap to reveal').click();
    await expect(imp.getByText('Snake Charmer', { exact: true })).toBeVisible();
    const updated = await (await page.request.get(api + '/st')).json() as StView;
    expect(updated.seats[0]).toMatchObject({ currentCharacterId: 'imp', alignment: 'evil' });
    expect(updated.seats[1]).toMatchObject({ currentCharacterId: 'snakecharmer', alignment: 'good' });
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

async function executeByVote(page: Page, stPath: string, nominator: string, nominee: string, votes: number) {
  await page.getByLabel('Nominator', { exact: true }).selectOption({ label: nominator });
  await page.getByLabel('Nominee', { exact: true }).selectOption({ label: nominee });
  await button(page, 'Nominate').click();
  const row = page.getByRole('listitem').filter({ hasText: nominator + ' → ' + nominee });
  await expect(row).toBeVisible();
  const current = await page.request.get(stPath);
  await expect(current).toBeOK();
  const { day } = await current.json() as StView;
  const nominationId = day?.nominations.at(-1)?.id;
  expect(nominationId).toBeTruthy();
  await expect(await page.request.post(stPath + '/votes', { data: { nominationId, count: votes } })).toBeOK();
  await expect(row.getByText('On the block', { exact: true })).toBeVisible();
  await confirm(page, 'Execute ' + nominee);
  await expect(page.getByText("Today's execution is done.", { exact: true })).toBeVisible();
}

test('Sects & Violets plays as a regular game through a secret swap, executions and CSV export', async ({ browser, page }) => {
  const contexts = new Map<string, BrowserContext>();
  try {
    await page.goto('/st');
    await page.getByLabel('Group name').fill('Sects & Violets browser check');
    const created = page.waitForResponse(response => response.url().endsWith('/api/groups') && response.request().method() === 'POST');
    await button(page, 'Create group').click();
    const { groupCode } = await (await created).json();
    await page.getByLabel('Script', { exact: true }).selectOption({ label: 'Sects & Violets' });
    await expect(page.getByLabel('Practice game (left out of stats)')).not.toBeChecked();
    await page.getByLabel('Your name (Storyteller)').fill('Storyteller');
    await button(page, 'Create game').click();
    await page.waitForURL(/\/st\/[0-9a-f-]{36}$/);
    const gameId = new URL(page.url()).pathname.split('/').at(-1)!;
    const api = '/api/games/' + gameId;
    async function view(): Promise<StView> {
      const response = await page.request.get(api + '/st');
      await expect(response).toBeOK();
      return response.json();
    }
    const started = await view();
    expect(started.game).toMatchObject({ playerCount: 7, scriptId: 'sects-and-violets', isPractice: false });

    const phones = new Map<string, Page>();
    for (const { name } of CAST) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.set(name, context);
      await expect(await context.request.post('/api/join', {
        data: { roomCode: started.game.roomCode, player: { newName: name } },
      })).toBeOK();
      if (['Ada', 'Cora', 'Devin', 'Gray'].includes(name)) {
        const phone = await context.newPage();
        await phone.goto('/play/' + gameId);
        phones.set(name, phone);
      }
    }
    const phone = (name: string) => phones.get(name)!;
    const { seats } = await view();
    const seatId = (name: string) => seats.find(seat => seat.displayName === name)!.id;
    await expect(await page.request.post(api + '/st/setup', { data: {
      assignments: CAST.map(({ name, id }) => ({ seatId: seatId(name), characterId: id })),
      bluffs: ['oracle', 'juggler', 'sage'],
      drunkShownCharacterId: null,
      redHerringSeatId: null,
    } })).toBeOK();
    await expect(await page.request.post(api + '/st/start', { data: {} })).toBeOK();
    for (const { name, role } of CAST) {
      if (phones.has(name)) {
        await button(phone(name), 'Tap to reveal').click();
        await expect(phone(name).getByText(role, { exact: true })).toBeVisible();
        await phone(name).getByRole('button', { name: /^Got it/ }).click();
      } else {
        const reveal = await contexts.get(name)!.request.post(api + '/reveal');
        await expect(reveal).toBeOK();
        expect(await reveal.json()).toMatchObject({ card: { characterName: role } });
      }
    }

    await expectCharacterPdf(phone('Ada'), 'Sects & Violets',
      'https://img1.wsimg.com/blobby/go/6e24f0b1-27e8-4247-8677-8dc20ee179f9/Sects%20%26%20Violets%20script%20only.pdf', {
        name: 'Mathematician', scriptSize: 25,
        scriptId: 'sects-and-violets', travellerEdition: 'snv',
      });

    await confirm(page, 'Dusk: send prompts');

    const rulings = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Storyteller rulings', exact: true }) });
    const player = rulings.getByRole('combobox', { name: 'Player', exact: true });
    await player.selectOption(seatId('Ada'));
    await rulings.getByText('Private conversation', { exact: true }).click();
    await rulings.getByLabel('Private message').fill('Your reading is 3.');
    await rulings.getByRole('button', { name: 'Send private message' }).click();
    await phone('Ada').getByRole('button', { name: /^Storyteller, new private message$/ }).click();
    await expect(phone('Ada').getByText('Your reading is 3.', { exact: true })).toBeVisible();
    await rulings.getByText('Private conversation', { exact: true }).click();
    await phone('Ada').getByLabel('Private message').fill('Understood.');
    await button(phone('Ada'), 'Send private message').click();
    await expect(player.locator('option').filter({ hasText: 'Ada' })).toHaveText('1. Ada · new message');
    await button(phone('Ada'), 'Back').click();
    const other = await contexts.get('Ember')!.request.get(api + '/storyteller?seatId=' + seatId('Ada'));
    expect(await other.json()).toEqual({ messages: [] });

    await player.selectOption(seatId('Cora'));
    await rulings.getByText('Character and alignment', { exact: true }).click();
    const secondPlayer = rulings.getByRole('combobox', { name: 'Change a second player' });
    const coraCharacter = rulings.getByRole('combobox', { name: 'Cora character', exact: true });
    const coraAlignment = rulings.getByRole('combobox', { name: 'Cora alignment', exact: true });
    await secondPlayer.selectOption(seatId('Gray'));
    await expect(coraCharacter).toHaveValue('vortox');
    await coraAlignment.selectOption('evil');
    await secondPlayer.selectOption('');
    await expect(coraCharacter).toHaveValue('snakecharmer');
    await expect(coraAlignment).toHaveValue('good');
    await expect(button(page, 'Save role changes')).toBeDisabled();

    await pickPlayer(phone('Cora'), 'Gray');
    const charm = page.getByRole('listitem').filter({ hasText: 'Snake Charmer · Cora' });
    await expect(charm).toContainText('Cora becomes the Vortox.');
    await expect(charm).toContainText('Gray becomes the Snake Charmer.');
    await expect(charm).toContainText('Gray is poisoned.');
    await expect(charm.getByRole('button', { name: 'Change', exact: true })).toHaveCount(0);
    await button(phone('Gray'), 'Tap to reveal').click();
    await expect(phone('Gray').getByText('Snake Charmer', { exact: true })).toBeVisible();
    await phone('Gray').getByRole('button', { name: /^Got it/ }).click();
    await button(phone('Cora'), 'Tap to reveal').click();
    await expect(phone('Cora').getByText('Vortox', { exact: true })).toBeVisible();
    await expect(phone('Cora').getByText(/Townsfolk abilities give false information/)).toBeVisible();
    await phone('Cora').getByRole('button', { name: /^Got it/ }).click();
    await phone('Cora').getByRole('button', { name: /^Storyteller, new private message$/ }).click();
    await expect(phone('Cora').getByText('Your character is now Vortox. Your alignment is evil.', { exact: true })).toBeVisible();
    await button(phone('Cora'), 'Back').click();
    await expect.poll(async () => (await view()).seats.find(s => s.displayName === 'Gray')).toMatchObject({
      currentCharacterId: 'snakecharmer', alignment: 'good',
    });

    await understandAll(page);
    await confirm(page, 'Dawn');
    await expect(page.getByRole('heading', { name: 'Day 1', exact: true }).first()).toBeVisible();
    await executeByVote(page, api + '/st', 'Basil', 'Finch', 4);

    await confirm(page, 'Dusk: send prompts');
    await button(phone('Cora'), 'Tap to reveal').click();
    await phone('Cora').getByRole('button', { name: /^Got it/ }).click();
    await pickPlayer(phone('Cora'), 'Devin');
    const demonRow = page.getByRole('listitem').filter({ hasText: 'Vortox · Cora' });
    await expect(demonRow).toContainText('Chose Devin');
    await demonRow.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(demonRow.getByRole('button', { name: 'Change', exact: true })).toBeVisible();
    await expect.poll(async () => (await view()).seats.find(s => s.displayName === 'Devin')?.isAlive).toBe(false);
    await expect(phone('Devin').getByText('You are dead · ghost vote ready', { exact: true })).toHaveCount(0);
    await understandAll(page);
    await confirm(page, 'Dawn');
    await expect(page.getByRole('heading', { name: 'Day 2', exact: true }).first()).toBeVisible();
    await expect(phone('Devin').getByText('You are dead · ghost vote ready', { exact: true })).toBeVisible();
    await executeByVote(page, api + '/st', 'Ada', 'Cora', 3);

    await button(page, 'End the game').click();
    await page.getByRole('radio', { name: 'Good wins: the Demon was executed', exact: true }).click();
    await confirm(page, 'End game');
    await expect(phone('Ada').getByText('Good wins', { exact: true })).toBeVisible();
    const response = await page.request.get('/api/groups/' + groupCode + '/export');
    await expect(response).toBeOK();
    const csv = unzipSync(new Uint8Array(await response.body()));
    expect(strFromU8(csv['games.csv'])).toContain('sects-and-violets');
    expect(strFromU8(csv['events.csv'])).toContain('Your reading is 3.');
    expect(strFromU8(csv['role_changes.csv'])).toContain('snakecharmer,vortox,good,evil');
  } finally {
    await Promise.all(Array.from(contexts.values(), context => context.close()));
  }
});
