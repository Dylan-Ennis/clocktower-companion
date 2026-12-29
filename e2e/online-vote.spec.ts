// Online games: a player nominates from their phone, the Storyteller starts the vote, and the
// phones vote in turn around the circle. A turn nobody takes counts as no.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const NAMES = ['Ann', 'Bo', 'Cy', 'Di', 'Ed'];
const ROLES = ['mayor', 'chef', 'empath', 'poisoner', 'imp'];

test('nominating and voting on the phone, in turn', async ({ browser }) => {
  test.setTimeout(90_000);
  const stContext = await browser.newContext({ viewport: { width: 900, height: 1200 } });
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `Online ${Date.now()}` } })).json();
  const game = await (await st.post('/api/games', {
    data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true, playMode: 'online' },
  })).json();
  const phones: BrowserContext[] = [];
  for (const name of NAMES) {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
    expect((await c.request.post('/api/join', { data: { roomCode: game.roomCode, player: { newName: name } } })).ok()).toBe(true);
    phones.push(c);
  }
  const view = await (await st.get(`/api/games/${game.gameId}/st`)).json();
  const seatIds: string[] = view.seats.map((s: { id: string }) => s.id);
  const stApi = async (path: string, body: unknown = {}) => expect((await st.post(`/api/games/${game.gameId}/st/${path}`, { data: body })).ok(), path).toBe(true);
  await stApi('setup', { assignments: seatIds.map((seatId, i) => ({ seatId, characterId: ROLES[i] })), bluffs: ['slayer', 'virgin', 'soldier'], drunkShownCharacterId: null, redHerringSeatId: null });
  for (const step of ['start', 'dusk', 'dawn']) await stApi(step);
  // Every phone has seen its cards, so it sits on the waiting screen.
  for (const c of phones) {
    for (let i = 0; i < 5; i++) {
      const r = await (await c.request.post(`/api/games/${game.gameId}/reveal`)).json();
      if (!r.card) break;
    }
  }
  const pages: Page[] = [];
  for (const c of phones) {
    const p = await c.newPage();
    await p.goto(`/play/${game.gameId}`);
    pages.push(p);
  }
  const [ann, bo, cy, di, ed] = pages;

  // The dev server builds a route on its first use, which can outlast a 10-second turn: build these two now.
  for (const path of ['vote', 'vote/hand']) await phones[0].request.post(`/api/games/${game.gameId}/${path}`, { data: {} });

  // Cy nominates Ed from the phone.
  await cy.getByRole('button', { name: 'Nominations' }).click();
  await cy.getByRole('button', { name: 'Ed', exact: true }).click();
  await cy.getByRole('button', { name: 'Nominate Ed' }).click();
  await expect(cy.getByRole('button', { name: 'Nominations' })).toBeVisible(); // back on the waiting screen

  // The Storyteller sees it and starts the vote.
  const stPage = await stContext.newPage();
  await stPage.goto(`/st/${game.gameId}`);
  await expect(stPage.getByText('Players talk in the chat and vote on their phones. When the day ends, start the night.')).toBeVisible();
  await expect(stPage.getByText(/Run the day at the table/)).toHaveCount(0);
  await stPage.getByRole('button', { name: 'Start the vote' }).click();
  await expect(stPage.getByRole('status')).toContainText('The phones are voting');

  // Every phone shows the vote; only the voter whose turn it is gets the buttons. Ann is first.
  // Who is on trial is the biggest thing on screen, and the table shows whose turn it is and who's next.
  for (const p of pages) await expect(p.getByRole('heading', { name: 'Vote on Ed' })).toBeVisible();
  await expect(bo.getByText('Cy nominated')).toBeVisible();
  await expect(bo.locator('[data-seat="5"][data-vote="nominee"]')).toBeVisible();
  await expect(bo.locator('[data-seat="1"][data-vote="current"]')).toBeVisible();
  await expect(bo.getByText('Ann is voting')).toBeVisible();
  await expect(bo.getByText('Next: you')).toBeVisible();
  await expect(ann.getByText('Your turn')).toBeVisible();
  await expect(bo.getByRole('button', { name: 'Yes', exact: true })).toHaveCount(0);
  await bo.getByRole('button', { name: 'Raise hand', exact: true }).click();
  await expect(ann.locator('[data-seat="2"][data-hand="raised"]')).toBeVisible();
  await expect(ann.locator('[data-seat="2"][data-vote="yes"]')).toHaveCount(0);
  await expect(stPage.getByText('Bo has their hand up.')).toBeVisible();
  await bo.getByRole('button', { name: 'Lower hand', exact: true }).click();
  await expect(ann.locator('[data-seat="2"][data-hand="raised"]')).toHaveCount(0);
  await ann.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(bo.getByText('Your turn')).toBeVisible();
  await bo.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(cy.getByText('Your turn')).toBeVisible();
  await cy.getByRole('button', { name: 'No', exact: true }).click();
  // Di lets the turn run out: it counts as no, and Ed is up.
  await expect(di.getByText('Your turn')).toBeVisible();
  await expect(ed.getByText('Your turn')).toBeVisible({ timeout: 20_000 });
  await expect(ed.locator('[data-seat="4"][data-vote="no"]')).toBeVisible();
  await expect(ed.locator('[data-seat="1"][data-vote="yes"]')).toBeVisible();
  await ed.getByRole('button', { name: 'Yes', exact: true }).click();

  // The vote is over: 3 votes, enough with 5 alive, so Ed is on the block.
  await expect(stPage.getByText('On the block', { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  await ann.getByRole('button', { name: 'Nominations' }).click();
  await expect(ann.getByText('3 votes · on the block')).toBeVisible();
  for (const c of [...phones, stContext]) await c.close();
});
