import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { StView } from '../src/server/stView';
import { understandAll, understandAllByApi } from './night';

test.use({ actionTimeout: 25000 });

const CAST = [
  { name: 'Ada', id: 'clockmaker' }, { name: 'Basil', id: 'savant' }, { name: 'Cora', id: 'artist' }, { name: 'Devin', id: 'oracle' },
  { name: 'Ember', id: 'flowergirl' }, { name: 'Finch', id: 'towncrier' }, { name: 'Gale', id: 'mutant' },
  { name: 'Hollis', id: 'eviltwin' }, { name: 'Indra', id: 'pithag' }, { name: 'Jules', id: 'fanggu' },
];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('the Pit-Hag makes a good player the Evil Twin: a new pair, with the sides the right way round', async ({ browser, page }, info) => {
  test.setTimeout(180_000);
  const contexts: BrowserContext[] = [];
  try {
    const { groupCode } = await (await page.request.post('/api/groups', { data: { name: 'New Evil Twin' } })).json();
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
    const becomes = (phase: string, name: string, characterId: string, alignment: string) =>
      st('rulings', { phase, kind: 'roles', changes: [{ seatId: seatOf(name), characterId, alignment }] });
    await st('setup', {
      assignments: seats.map((seat, i) => ({ seatId: seat.id, characterId: CAST[i].id })), bluffs: ['sage', 'juggler', 'seamstress'], drunkShownCharacterId: null, redHerringSeatId: null,
    });
    await st('start');
    await readCards();
    await st('dusk');

    // Night 1: Hollis is the Evil Twin and Ada the good twin. By day Hollis becomes the Witch.
    await page.goto('/st/' + gameId);
    const pick = (name: string) => page.getByRole('listitem').filter({ hasText: 'Evil Twin · ' + name });
    await pick('Hollis').getByLabel('Good twin').selectOption({ label: 'Ada' });
    await button(page, 'Confirm').first().click();
    const grimoire = page.getByLabel('Grimoire and players');
    await expect(grimoire.getByText('Good twin · paired with Hollis')).toBeVisible();
    await understandAllByApi(page.request, api);
    await st('dawn');
    await readCards();
    await becomes('D1', 'Hollis', 'witch', 'evil');
    await expect(grimoire.getByText('Was the good twin · with Hollis')).toBeVisible();

    // Night 2: the Pit-Hag turns Basil into the Evil Twin, and Basil stays good.
    await st('dusk');
    const hag = contexts[8].request;
    const { prompt } = await (await hag.get(api + '/prompt')).json();
    await expect(await hag.post(api + '/prompt', { data: { promptId: prompt.promptId, targetSeatIds: [seatOf('Basil')], characterId: 'eviltwin' } })).toBeOK();
    await becomes('N2', 'Basil', 'eviltwin', 'good');
    await pick('Basil').getByLabel('Evil twin').selectOption({ label: 'Indra' });
    await page.screenshot({ path: info.outputPath('1-pick.png'), fullPage: true });
    await pick('Basil').getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(pick('Basil')).toContainText('Indra learns at dawn that Basil is the Evil Twin but is good, and that they are the evil one of the pair.');
    await expect(grimoire.getByText('Good twin · paired with Indra')).toBeVisible();
    await expect(grimoire.getByText('Was the good twin · with Hollis')).toBeVisible();
    await understandAll(page);
    await button(page, 'Dawn').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Yes', exact: true }).click();
    await expect(page.getByText(/Twins: Basil \(Evil Twin\) and Indra\. If Basil is executed, evil wins\./)).toBeVisible();
    await page.screenshot({ path: info.outputPath('2-day.png'), fullPage: true });

    const told = async (i: number, words: string, cardsBefore = 0) => {
      const phone = await contexts[i].newPage();
      await phone.goto('/play/' + gameId);
      for (let n = 0; n < cardsBefore; n++) {
        await button(phone, 'Tap to reveal').click();
        await phone.getByRole('button', { name: /^Got it/ }).click();
      }
      await button(phone, 'Tap to reveal').click();
      await expect(phone.getByText(words)).toBeVisible();
      await phone.screenshot({ path: info.outputPath(`3-phone-${i}.png`) });
    };
    await told(8, 'Basil is the Evil Twin, but is good. You are the evil one of the pair.');
    await told(1, 'Your evil twin is Indra, the Pit-Hag. You are the good twin.', 1); // after the card with the new role
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
