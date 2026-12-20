// The table screen, the day timer and notes, in real browsers: a Storyteller, five phones and a
// shared "TV" page. As in full-game.spec.ts, the phones go through the screens a player uses and
// the Storyteller's moves go through its own API unless the step is about the Storyteller's screen.
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import data from '../src/data/characters/trouble-brewing.json' with { type: 'json' };

const NAMES = ['Ann', 'Bo', 'Cy', 'Di', 'Ed'];
const ROLES = ['chef', 'empath', 'monk', 'poisoner', 'imp'];
const CHARACTER_NAMES = data.characters.map(c => c.name);

/** The table is public: it must never show a character name. */
async function showsNoCharacter(page: Page, who: string) {
  const text = await page.locator('body').innerText();
  for (const name of CHARACTER_NAMES) {
    expect(new RegExp(`\\b${name}\\b`).test(text), `${who} shows "${name}"`).toBe(false);
  }
}

/** The table sits in a box: a frame with a visible border that holds every seat. */
async function isFramed(page: Page, who: string) {
  const frame = page.locator('[data-table-frame]');
  await expect(frame, `${who} has a frame`).toBeVisible();
  const border = await frame.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth));
  expect(border, `${who}'s frame has a border`).toBeGreaterThan(0);
  const box = (await frame.boundingBox())!;
  for (const seat of await page.locator('[data-seat]').all()) {
    const s = (await seat.boundingBox())!;
    const inside = s.x >= box.x && s.y >= box.y && s.x + s.width <= box.x + box.width && s.y + s.height <= box.y + box.height;
    expect(inside, `${who}: every seat is inside the frame`).toBe(true);
  }
}

/** Taps the shared card, closes it, and waits for the phone to settle. */
async function reveal(page: Page) {
  await page.getByRole('button', { name: 'Tap to reveal' }).click();
  const gotIt = page.getByRole('button', { name: /Got it/ });
  await expect(gotIt).toBeVisible();
  await gotIt.click();
  await expect(page.getByText('Waiting for the Storyteller…')).toBeVisible();
}

/** Answers the night prompt with the first of `prefer` that can be chosen (or the first choice). */
async function answer(page: Page, prefer: string[] = []) {
  await page.getByRole('button', { name: 'Tap to reveal' }).click();
  const choices = page.locator('ul[aria-label="Players"] button:not([disabled])');
  await expect(choices.first()).toBeVisible();
  let picked = false;
  for (const name of prefer) {
    const b = choices.filter({ hasText: name });
    if (await b.count()) { await b.first().click(); picked = true; break; }
  }
  if (!picked) await choices.first().click();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Waiting for the Storyteller…')).toBeVisible();
}

test('the table, the timer and notes', async ({ browser }) => {
  const contexts: BrowserContext[] = [];
  const open = async (viewport = { width: 390, height: 844 }) => {
    const c = await browser.newContext({ viewport });
    contexts.push(c);
    return c;
  };

  // ---------------------------------------------------------------- the Storyteller and the TV
  const stContext = await open();
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `Table ${Date.now()}` } })).json();
  const game = await (await st.post('/api/games', { data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true } })).json();
  const stApi = (path: string, body: unknown = {}) => st.post(`/api/games/${game.gameId}/st/${path}`, { data: body });
  const stPage = await stContext.newPage();
  await stPage.goto(`/st/${game.gameId}`);
  await expect(stPage.getByText(game.roomCode).first()).toBeVisible();
  // The Storyteller's screen offers the link for a TV.
  await expect(stPage.getByText(`/table/${game.roomCode}`)).toBeVisible();

  const tablePage = await (await open({ width: 1280, height: 720 })).newPage();
  await tablePage.goto(`/table/${game.roomCode}`);
  const seat = (n: number) => tablePage.locator(`[data-seat="${n}"]`);
  // Before the game: the room code, and how to join.
  await expect(tablePage.getByText(game.roomCode).first()).toBeVisible();
  await expect(tablePage.getByText(/\/join/)).toBeVisible();
  await expect(tablePage.locator('[data-seat]')).toHaveCount(0);

  // ---------------------------------------------------------------- five phones join
  const phones: Page[] = [];
  const sent: string[] = [];
  for (const name of NAMES) {
    const page = await (await open()).newPage();
    await page.goto(`/join?code=${game.roomCode}`);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByPlaceholder('Type your name').fill(name);
    await page.getByRole('button', { name: /Join as new player/ }).click();
    await expect(page.getByText("You're in the circle")).toBeVisible();
    // Everything this phone sends, to show later that notes never leave it.
    page.on('request', r => sent.push(`${r.method()} ${r.url()} ${r.postData() ?? ''}`));
    phones.push(page);
  }
  await expect(tablePage.locator('[data-seat]')).toHaveCount(5);
  for (const [i, name] of NAMES.entries()) await expect(seat(i + 1)).toContainText(name);
  await isFramed(tablePage, 'the TV table');

  // ---------------------------------------------------------------- setup and start
  const view = await (await st.get(`/api/games/${game.gameId}/st`)).json();
  const seatOf = (name: string) => view.seats.find((s: { displayName: string }) => s.displayName === name).id as string;
  const assignments = NAMES.map((n, i) => ({ seatId: seatOf(n), characterId: ROLES[i] }));
  expect((await stApi('setup', { assignments, bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null })).ok()).toBe(true);
  expect((await stApi('start')).ok()).toBe(true);
  for (const page of phones) {
    await expect(page.getByRole('button', { name: 'Tap to reveal' })).toBeVisible();
    await reveal(page);
  }

  await expect(tablePage.getByText('Night 1').first()).toBeVisible();
  await expect(tablePage.locator('[data-seat]')).toHaveCount(5);
  await expect(tablePage.locator('[data-seat][data-dead="false"][data-ghost="none"]')).toHaveCount(5);
  await showsNoCharacter(tablePage, 'the table');

  // ---------------------------------------------------------------- night 1: nobody dies
  expect((await stApi('dusk')).ok()).toBe(true);
  for (const page of phones) await answer(page);
  expect((await stApi('dawn')).ok()).toBe(true);
  for (const page of phones) {
    await expect(page.getByRole('button', { name: 'Tap to reveal' })).toBeVisible();
    await reveal(page);
  }
  await expect(tablePage.getByText('Day 1').first()).toBeVisible();
  await expect(tablePage.locator('[data-seat][data-dead="false"]')).toHaveCount(5);

  // ---------------------------------------------------------------- night 2: the Imp kills Ann
  expect((await stApi('dusk')).ok()).toBe(true);
  await expect(tablePage.getByText('Night 2').first()).toBeVisible();
  for (const [i, page] of phones.entries()) await answer(page, NAMES[i] === 'Ed' ? ['Ann'] : ['Bo', 'Cy']);
  expect((await stApi('kill', { outcome: 'kill_succeeded', diedSeatId: seatOf('Ann'), newImpSeatId: null })).ok()).toBe(true);
  // The kill is confirmed, but the table must not show it before dawn: not live, and not on a fresh load.
  await tablePage.reload();
  await expect(tablePage.locator('[data-seat]')).toHaveCount(5);
  await expect(seat(1)).toHaveAttribute('data-dead', 'false');
  await expect(seat(1)).toHaveAttribute('data-ghost', 'none');

  expect((await stApi('dawn')).ok()).toBe(true);
  await expect(tablePage.getByText('Day 2').first()).toBeVisible();
  await expect(seat(1)).toHaveAttribute('data-dead', 'true');
  await expect(seat(1)).toHaveAttribute('data-ghost', 'ready');
  await expect(tablePage.locator('[data-seat][data-dead="false"]')).toHaveCount(4);
  for (const page of phones) {
    await expect(page.getByRole('button', { name: 'Tap to reveal' })).toBeVisible();
    await reveal(page);
  }

  expect((await stApi('ghost-vote', { seatId: seatOf('Ann'), used: true })).ok()).toBe(true);
  await expect(seat(1)).toHaveAttribute('data-ghost', 'used');
  expect((await stApi('ghost-vote', { seatId: seatOf('Ann'), used: false })).ok()).toBe(true);
  await expect(seat(1)).toHaveAttribute('data-ghost', 'ready');
  await showsNoCharacter(tablePage, 'the table');

  // ---------------------------------------------------------------- the day timer, on every screen
  const everyScreen = [...phones, tablePage];
  expect((await stApi('timer', { action: 'start', minutes: 5 })).ok()).toBe(true);
  await Promise.all(everyScreen.map(page => expect(page.getByText(/^(5:00|4:5\d)$/)).toBeVisible()));
  // On a short phone (an iPhone SE in Safari) the timer must not run into the logo.
  await phones[0].setViewportSize({ width: 375, height: 553 });
  const timerBox = await phones[0].getByText(/^\d:\d\d$/).boundingBox();
  const logoBox = await phones[0].locator('main svg').first().boundingBox();
  expect(timerBox && logoBox && timerBox.y + timerBox.height <= logoBox.y, 'the timer ends above the logo').toBe(true);
  await phones[0].setViewportSize({ width: 390, height: 844 });
  expect((await stApi('timer', { action: 'end' })).ok()).toBe(true);
  await Promise.all(everyScreen.map(page => expect(page.getByText("Time's up")).toBeVisible()));
  expect((await stApi('timer', { action: 'clear' })).ok()).toBe(true);
  await Promise.all(everyScreen.map(page => expect(page.getByText("Time's up")).toHaveCount(0)));

  // ---------------------------------------------------------------- the Storyteller's own controls
  // The timer box: 5 minutes to start with; set 3 and start.
  const stButton = (name: string) => stPage.getByRole('button', { name, exact: true });
  const aPhone = phones[4];
  await stButton('One minute less').click();
  await stButton('One minute less').click();
  await expect(stPage.getByText('3 min')).toBeVisible();
  await stButton('Start').click();
  await expect(aPhone.getByText(/^(3:00|2:5\d)$/)).toBeVisible();
  // Each phone asks again every few seconds, so the clock has moved on by the time a change shows.
  // The windows are wide enough for that and still can't be mistaken for the step before.
  await stButton('+1 min').click();
  await expect(aPhone.getByText(/^(4:00|3:[3-5]\d)$/)).toBeVisible();
  await stButton('−1 min').click();
  await stButton('−1 min').click();
  await expect(aPhone.getByText(/^(2:00|1:[2-5]\d)$/)).toBeVisible();
  await stButton('End now').click();
  await expect(aPhone.getByText("Time's up")).toBeVisible();
  await expect(tablePage.getByText("Time's up")).toBeVisible();
  await stButton('Hide').click();
  await expect(aPhone.getByText("Time's up")).toHaveCount(0);
  await expect(tablePage.getByText("Time's up")).toHaveCount(0);

  // A death the Storyteller forgot to confirm last night, marked from the grimoire.
  await stButton('Mark Bo dead').click();
  await expect(stPage.getByText('How did they die?')).toBeVisible();
  await stButton('The Demon, last night').click();
  await expect(seat(2)).toHaveAttribute('data-dead', 'true');
  await expect(stPage.getByText('killed by the Demon (marked late)')).toBeVisible();
  await stButton("Undo Bo's death").click();
  await expect(seat(2)).toHaveAttribute('data-dead', 'false');
  await expect(stPage.getByText('killed by the Demon (marked late)')).toHaveCount(0);
  // A death from an earlier night can't be undone from here.
  await expect(stButton("Undo Ann's death")).toHaveCount(0);
  await showsNoCharacter(tablePage, 'the table');

  // ---------------------------------------------------------------- the table on a phone
  /** `lower` starts below where `upper` ends. */
  const isBelow = async (upper: Locator, lower: Locator) => {
    const [a, b] = [await upper.boundingBox(), await lower.boundingBox()];
    expect(a && b && b.y >= a.y + a.height - 1, 'the second thing sits below the first').toBe(true);
  };
  const cy = phones[2];
  const chip = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  await chip(cy, 'Table').click();
  await expect(cy.locator('[data-seat]')).toHaveCount(5);
  // As in the approved mockup: the phase and "The table" above the picture, "Back" under it.
  await expect(cy.getByRole('heading', { name: 'The table' })).toBeVisible();
  await expect(cy.locator('p').filter({ hasText: /^Day 2$/ })).toBeVisible();
  await isBelow(cy.locator('svg:has([data-seat])'), chip(cy, 'Back'));
  await isFramed(cy, "a phone's table");
  await expect(cy.locator('[data-seat="1"]')).toHaveAttribute('data-dead', 'true');
  await expect(cy.locator('[data-seat][data-dead="false"]')).toHaveCount(4);
  await showsNoCharacter(cy, "a phone's table");
  await chip(cy, 'Back').click();
  await expect(cy.getByText('Waiting for the Storyteller…')).toBeVisible();

  // ---------------------------------------------------------------- private notes
  const NOTE = 'quiet all day zq1x';
  const FREE = 'ask about the vote zq2x';
  const LATE = 'changed their story zq3x';
  await chip(cy, 'Notes').click();
  await expect(cy.getByText('Only on this phone. Nobody else sees it.')).toBeVisible();
  // As in the approved mockup: "My notes" on top, then the notes, the privacy line, and "Back" last.
  await expect(cy.getByRole('heading', { name: 'My notes' })).toBeVisible();
  await isBelow(cy.getByLabel('Other notes'), cy.getByText('Only on this phone. Nobody else sees it.'));
  await isBelow(cy.getByText('Only on this phone. Nobody else sees it.'), chip(cy, 'Back'));
  // Their own seat has no note.
  await expect(cy.getByText('(you)')).toBeVisible();
  await expect(cy.getByLabel('Note on Cy')).toHaveCount(0);
  await cy.getByLabel('Note on Bo').fill(NOTE);
  await cy.getByLabel('Other notes').fill(FREE);
  // Saved as they type: a reload (or a closed tab) loses nothing.
  await cy.reload();
  await chip(cy, 'Notes').click();
  await expect(cy.getByLabel('Note on Bo')).toHaveValue(NOTE);
  await expect(cy.getByLabel('Other notes')).toHaveValue(FREE);
  // Nobody else's phone has them.
  const di = phones[3];
  await chip(di, 'Notes').click();
  await expect(di.getByLabel('Note on Bo')).toHaveValue('');
  await expect(di.getByLabel('Other notes')).toHaveValue('');
  await chip(di, 'Back').click();

  // ---------------------------------------------------------------- the character sheet
  // Anyone can check what a character does: the whole script, grouped, with when each wakes.
  await chip(di, 'Characters').click();
  await expect(di.getByRole('heading', { name: 'Characters' })).toBeVisible();
  const scriptPdf = di.getByRole('link', { name: 'Open script PDF for Trouble Brewing (opens in a new tab)' });
  await expect(scriptPdf).toHaveAttribute('href', 'https://img1.wsimg.com/blobby/go/6e24f0b1-27e8-4247-8677-8dc20ee179f9/Trouble%20is%20Brewing%20script%20only-bf3ceab.pdf');
  await expect(scriptPdf).toHaveAttribute('target', '_blank');
  for (const group of ['Townsfolk', 'Outsiders', 'Minions', 'Demon']) await expect(di.getByRole('heading', { name: group, exact: true })).toBeVisible();
  const empath = di.getByRole('listitem').filter({ hasText: 'Empath' });
  await expect(empath).toContainText('neighbours are evil');
  await expect(empath).toContainText('First night and each night');
  await expect(di.getByRole('listitem')).toHaveCount(22); // the whole script, not the bag
  await chip(di, 'Back').click();
  await expect(di.getByText('Waiting for the Storyteller…')).toBeVisible();

  // Dusk arrives while Notes is open (Review Focus 5): the phone goes straight to the shared card,
  // and the line just typed is still there afterwards.
  await cy.getByLabel('Note on Di').fill(LATE);
  expect((await stApi('dusk')).ok()).toBe(true);
  await expect(cy.getByRole('button', { name: 'Tap to reveal' })).toBeVisible();
  await expect(chip(cy, 'Notes')).toHaveCount(0);
  await expect(chip(cy, 'Table')).toHaveCount(0);
  await answer(cy, ['Bo']);
  await chip(cy, 'Notes').click();
  await expect(cy.getByLabel('Note on Di')).toHaveValue(LATE);
  await expect(cy.getByLabel('Note on Bo')).toHaveValue(NOTE);

  // The TV says so when it loses its connection, instead of quietly showing an old table.
  await tablePage.context().setOffline(true);
  await expect(tablePage.getByText('Connection lost — retrying…')).toBeVisible();
  await tablePage.context().setOffline(false);
  await expect(tablePage.getByText('Connection lost — retrying…')).toHaveCount(0);
  await expect(tablePage.locator('[data-seat]')).toHaveCount(5);

  // Notes never leave the phone: nothing any phone sent carries them.
  expect(sent.length).toBeGreaterThan(20);
  for (const marker of ['zq1x', 'zq2x', 'zq3x']) {
    expect(sent.filter(line => line.includes(marker)), `a phone sent a note (${marker})`).toEqual([]);
  }

  for (const c of contexts) await c.close();
});
