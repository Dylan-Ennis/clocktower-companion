// Exiling a Traveller: a show of hands in person, the phones online, and the pop-up that explains it.
import { expect, test, type Browser, type BrowserContext } from '@playwright/test';

const CAST = ['chef', 'empath', 'monk', 'poisoner', 'imp'];

/** Day 1 with P1 to P5 and Nora, a Bureaucrat: six players, so an exile needs three. Every phone has seen its cards. */
async function dayWithNora(browser: Browser, playMode: 'in_person' | 'online') {
  const st = await browser.newContext({ viewport: { width: 900, height: 1200 } });
  const { groupCode } = await (await st.request.post('/api/groups', { data: { name: `Exile ${playMode} ${Date.now()}` } })).json();
  const { gameId, roomCode } = await (await st.request.post('/api/games', {
    data: { groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true, playMode },
  })).json();
  const phones: BrowserContext[] = [];
  const join = async (player: { newName: string } | { playerId: string }) => {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await expect(await c.request.post('/api/join', { data: { roomCode, player } })).toBeOK();
    phones.push(c);
  };
  for (const n of [1, 2, 3, 4, 5]) await join({ newName: `P${n}` });
  const view = async () => (await st.request.get(`/api/games/${gameId}/st`)).json();
  const seats: { id: string; displayName: string }[] = (await view()).seats;
  const stApi = async (path: string, data: unknown = {}) => {
    await expect(await st.request.post(`/api/games/${gameId}/st/${path}`, { data })).toBeOK();
  };
  await stApi('setup', {
    assignments: seats.map((s, i) => ({ seatId: s.id, characterId: CAST[i] })), bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null,
  });
  for (const step of ['start', 'dusk', 'dawn']) await stApi(step);
  const reveal = async (c: BrowserContext) => {
    for (let i = 0; i < 6; i++) if (!(await (await c.request.post(`/api/games/${gameId}/reveal`)).json()).card) return;
  };
  for (const c of phones) await reveal(c);
  const open = async (i: number) => {
    const p = await phones[i].newPage();
    await p.goto(`/play/${gameId}`);
    return p;
  };
  const stPage = await st.newPage();
  await stPage.goto(`/st/${gameId}`);
  await stPage.getByText('Add a Traveller', { exact: true }).click();
  await stPage.getByLabel('Player name', { exact: true }).fill('Nora');
  await stPage.getByLabel('Traveller', { exact: true }).selectOption('bureaucrat');
  await stPage.getByLabel('Private alignment', { exact: true }).selectOption('evil');
  await stPage.getByRole('button', { name: 'Add Traveller', exact: true }).click();
  await expect(stPage.getByRole('button', { name: 'Remove Nora', exact: true })).toBeVisible();
  return { st, stPage, stApi, open, seats, phones, roomCode, close: () => Promise.all([st, ...phones].map(c => c.close())) };
}

test('in person: the pop-up explains the Traveller, and a show of hands exiles them', async ({ browser }) => {
  const g = await dayWithNora(browser, 'in_person');
  try {
    const chef = await g.open(0);
    await chef.getByRole('button', { name: 'Travellers, someone new', exact: true }).click();
    const help = chef.getByRole('dialog', { name: 'Travellers', exact: true });
    await expect(help.getByText('Nora · Bureaucrat', { exact: true })).toBeVisible();
    await expect(help.getByText(/their vote counts as three/)).toBeVisible();
    await expect(help.getByText(/3 of 6 right now/)).toBeVisible();
    await expect(help.getByText(/evil/i)).toHaveCount(0);
    await help.getByRole('button', { name: 'Close', exact: true }).click();
    // Read once, so the button is no longer lit.
    await expect(chef.getByRole('button', { name: 'Travellers', exact: true })).toBeVisible();

    const table = await g.st.newPage();
    await table.goto(`/table/${g.roomCode}`);
    const nora = table.locator('[data-seat="6"]');
    await expect(nora).toHaveAttribute('data-dead', 'false');

    const box = g.stPage.getByRole('region', { name: 'Exile', exact: true });
    await box.getByLabel('Traveller to exile').selectOption({ label: 'Nora · Bureaucrat' });
    const more = box.getByRole('button', { name: 'One hand more' });
    for (let i = 0; i < 2; i++) await more.click();
    await expect(box.getByRole('button', { name: 'Save: not exiled' })).toBeVisible();
    await more.click();
    await box.getByRole('button', { name: 'Save: exiled', exact: true }).click();
    await expect(box.getByText('exiled · 3 of 6')).toBeVisible();
    await expect(nora).toHaveAttribute('data-dead', 'true');
    await expect(nora).toHaveAttribute('data-ghost', 'ready');
    await box.getByRole('button', { name: "Undo Nora's exile" }).click();
    await expect(nora).toHaveAttribute('data-dead', 'false');
  } finally {
    await g.close();
  }
});

test('online: a dead player calls it, the phones answer, and the Storyteller closes it', async ({ browser }) => {
  const g = await dayWithNora(browser, 'online');
  try {
    await g.stApi('death', { seatId: g.seats[1].id });
    const [chef, dead, monk] = [await g.open(0), await g.open(1), await g.open(2)];
    await dead.getByRole('button', { name: 'Nominations' }).click();
    await dead.getByRole('button', { name: 'Exile Nora · Bureaucrat' }).click();
    for (const p of [chef, dead, monk]) await expect(p.getByRole('heading', { name: 'Exile Nora?' })).toBeVisible();
    await expect(chef.getByText('Called by P2')).toBeVisible();
    await dead.getByRole('button', { name: 'Support', exact: true }).click();
    await chef.getByRole('button', { name: 'Support', exact: true }).click();
    await monk.getByRole('button', { name: "Don't support", exact: true }).click();
    const box = g.stPage.getByRole('region', { name: 'Exile', exact: true });
    await expect(box.getByText('2 support · 3 needed of 6 · 3 of 6 answered')).toBeVisible();
    await expect(box.getByRole('button', { name: 'Close: not exiled' })).toBeVisible();
    // Monk changes their mind.
    await monk.getByRole('button', { name: 'Support', exact: true }).click();
    await expect(chef.getByText('3 support · 3 needed of 6')).toBeVisible();
    await box.getByRole('button', { name: 'Close: exiled' }).click();
    await expect(chef.getByRole('heading', { name: 'Exile Nora?' })).toHaveCount(0);
    await expect(box.getByText('exiled · 3 of 6')).toBeVisible();
    await dead.getByRole('button', { name: 'Nominations' }).click();
    await expect(dead.getByRole('button', { name: 'Exile Nora · Bureaucrat' })).toHaveCount(0);
  } finally {
    await g.close();
  }
});

test('the pop-up steps aside when the phone gets its night prompt', async ({ browser }) => {
  const g = await dayWithNora(browser, 'in_person');
  try {
    const poisoner = await g.open(3);
    await poisoner.getByRole('button', { name: /^Travellers/ }).click();
    const help = poisoner.getByRole('dialog', { name: 'Travellers', exact: true });
    await expect(help).toBeVisible();
    await g.stApi('dusk');
    await expect(poisoner.getByRole('button', { name: 'Tap to reveal', exact: true })).toBeVisible();
    await expect(help).toHaveCount(0);
  } finally {
    await g.close();
  }
});

test('the pop-up never hides a vote or an exile, and a refusal stays readable', async ({ browser }) => {
  const g = await dayWithNora(browser, 'online');
  try {
    const chef = await g.open(0);
    const help = chef.getByRole('dialog', { name: 'Travellers', exact: true });
    const openHelp = () => chef.getByRole('button', { name: /^Travellers/ }).click();

    // A refusal is still there after the phone has checked for news again.
    await chef.getByRole('button', { name: 'Nominations' }).click();
    await chef.route('**/exile', route => route.fulfill({ status: 409, json: { error: 'INVALID_STATE', message: 'Another exile is still going' } }));
    await chef.getByRole('button', { name: 'Exile Nora · Bureaucrat' }).click();
    const refusal = chef.getByText('Another exile is still going');
    await expect(refusal).toBeVisible();
    for (let i = 0; i < 2; i++) await chef.waitForResponse(r => r.url().endsWith('/me'));
    await chef.waitForTimeout(300);
    await expect(refusal).toBeVisible();
    await chef.unroute('**/exile');
    await chef.getByRole('button', { name: 'Back', exact: true }).click();

    // An exile that starts while the pop-up is open takes over the phone; its "?" still opens the pop-up.
    await openHelp();
    await expect(help).toBeVisible();
    const nora = (await (await g.st.request.get(g.stPage.url().replace('/st/', '/api/games/') + '/st')).json()).seats[5].id;
    await g.stApi('exile', { action: 'call', travellerSeatId: nora });
    await expect(chef.getByRole('heading', { name: 'Exile Nora?' })).toBeVisible();
    await expect(help).toHaveCount(0);
    await chef.getByRole('button', { name: 'How Travellers and exile work' }).click();
    await expect(help).toBeVisible();
    await help.getByRole('button', { name: 'Close', exact: true }).click();
    await g.stApi('exile', { action: 'close', passes: false, survives: false });

    // So does a vote.
    await openHelp();
    await expect(help).toBeVisible();
    await chef.setViewportSize({ width: 320, height: 568 });
    await g.stApi('nominate', { nominatorSeatId: g.seats[2].id, nomineeSeatId: g.seats[4].id });
    await g.stPage.getByRole('button', { name: 'Start the vote' }).click();
    await expect(chef.getByRole('heading', { name: 'Vote on P5' })).toBeVisible();
    await expect(help).toHaveCount(0);
    await expect(chef.getByRole('list', { name: 'Travellers at the table' })).toHaveCount(0);
    await expect(chef.getByRole('button', { name: 'Yes', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(chef.getByRole('button', { name: 'No', exact: true })).toBeInViewport({ ratio: 1 });
  } finally {
    await g.close();
  }
});
