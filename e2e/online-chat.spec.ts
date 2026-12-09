// Online games: the town square for everyone, and private chats that only their members read.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const NAMES = ['Ann', 'Bo', 'Cy', 'Di', 'Ed'];
const ROLES = ['mayor', 'chef', 'empath', 'poisoner', 'imp'];

test('the town square and a private chat', async ({ browser }) => {
  test.setTimeout(90_000);
  const stContext = await browser.newContext({ viewport: { width: 900, height: 1200 } });
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `Chat ${Date.now()}` } })).json();
  const game = await (await st.post('/api/games', {
    data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true, playMode: 'online' },
  })).json();
  // The join screen says messages are saved.
  const joiner = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const joinPage = await joiner.newPage();
  await joinPage.goto(`/join?code=${game.roomCode}`);
  const go = joinPage.getByRole('button', { name: 'Continue' });
  if (await go.isVisible()) await go.click();
  await expect(joinPage.getByText(/Every message, private ones too, is saved/)).toBeVisible();
  await joiner.close();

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
  for (const c of phones) {
    for (let i = 0; i < 5; i++) if (!(await (await c.request.post(`/api/games/${game.gameId}/reveal`)).json()).card) break;
  }
  const pages: Page[] = [];
  for (const c of phones) {
    const p = await c.newPage();
    await p.goto(`/play/${game.gameId}`);
    await p.getByRole('button', { name: 'Chat' }).click();
    pages.push(p);
  }
  const [ann, bo, , di, ed] = pages;

  // The town square: everyone reads it.
  await ann.getByLabel('Message', { exact: true }).fill('Bo is acting strange');
  await ann.getByRole('button', { name: 'Send' }).click();
  for (const p of pages) await expect(p.getByRole('log')).toContainText('Ann: Bo is acting strange');
  const stPage = await stContext.newPage();
  await stPage.goto(`/st/${game.gameId}`);
  await expect(stPage.getByRole('log')).toContainText('Ann: Bo is acting strange');

  // Di opens a private chat with Ed; only they read it, everyone sees that they talk.
  await di.getByRole('tab', { name: '+ Private' }).click();
  await di.getByRole('button', { name: 'Ed', exact: true }).click();
  await di.getByRole('button', { name: 'Talk with Ed' }).click();
  await di.getByLabel('Message', { exact: true }).fill('Claim the Chef');
  await di.getByRole('button', { name: 'Send' }).click();
  // Ed is told: Di's chat lights up until Ed opens it.
  const diTab = ed.getByRole('tab', { name: 'Di, new message' });
  await expect(diTab).toBeVisible();
  await diTab.click();
  await expect(ed.getByRole('log')).toContainText('Di: Claim the Chef');
  await expect(ed.getByRole('tab', { name: 'Di', exact: true })).toBeVisible();
  await expect(bo.getByRole('log')).toContainText('Di and Ed are talking privately.');
  await expect(stPage.getByRole('log')).toContainText('Di and Ed are talking privately.');
  for (const p of [ann, bo]) await expect(p.getByText('Claim the Chef')).toHaveCount(0);
  await expect(stPage.getByText('Claim the Chef')).toHaveCount(0);

  // A player away from the chat sees the Chat button light up for a private message.
  await bo.getByRole('button', { name: 'Back' }).click();
  await expect(bo.getByRole('button', { name: 'Chat', exact: true })).toBeVisible();
  const annApi = phones[0].request;
  const conv = await (await annApi.post(`/api/games/${game.gameId}/chat/private`, { data: { seatNumbers: [2] } })).json();
  expect((await annApi.post(`/api/games/${game.gameId}/chat`, { data: { conversationId: conv.conversationId, body: 'Are you really the Chef?' } })).ok()).toBe(true);
  const lit = bo.getByRole('button', { name: 'Chat, new private message' });
  await expect(lit).toBeVisible();
  await lit.click();
  await bo.getByRole('tab', { name: 'Ann, new message' }).click();
  await bo.getByRole('button', { name: 'Back' }).click();
  await expect(bo.getByRole('button', { name: 'Chat', exact: true })).toBeVisible();

  // At night players read but cannot write.
  await stApi('dusk');
  // Bo (the Chef) answers tonight's prompt, so the phone is back on the waiting screen.
  const boApi = phones[1].request;
  const { prompt } = await (await boApi.get(`/api/games/${game.gameId}/prompt`)).json();
  if (prompt) expect((await boApi.post(`/api/games/${game.gameId}/prompt`, { data: { promptId: prompt.promptId, targetSeatIds: [seatIds[0]] } })).ok()).toBe(true);
  await bo.reload();
  await bo.getByRole('button', { name: 'Chat' }).click();
  await expect(bo.getByText('The town sleeps.')).toBeVisible();
  for (const c of [...phones, stContext]) await c.close();
});
