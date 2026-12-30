import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { understandAllByApi } from './night';

const NAMES = ['Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus'];
const CASTS = {
  'trouble-brewing': { roles: ['washerwoman', 'empath', 'monk', 'poisoner', 'imp'], bluffs: [] },
  'bad-moon-rising': {
    roles: ['grandmother', 'sailor', 'chambermaid', 'exorcist', 'innkeeper', 'mastermind', 'shabaloth'],
    bluffs: ['gambler', 'gossip', 'professor'],
  },
  'sects-and-violets': {
    roles: ['clockmaker', 'dreamer', 'snakecharmer', 'artist', 'sage', 'witch', 'vortox'],
    bluffs: ['oracle', 'juggler', 'seamstress'],
  },
};

async function makeGame(browser: Browser, st: APIRequestContext, contexts: BrowserContext[], scriptId: keyof typeof CASTS) {
  const { roles, bluffs } = CASTS[scriptId];
  const groupResponse = await st.post('/api/groups', { data: { name: 'Private guesses browser check' } });
  await expect(groupResponse).toBeOK();
  const { groupCode } = await groupResponse.json();
  const gameResponse = await st.post('/api/games', { data: {
    groupCode, scriptId, playerCount: roles.length, storyteller: { newName: 'Storyteller' }, isPractice: true,
  } });
  await expect(gameResponse).toBeOK();
  const { gameId, roomCode } = await gameResponse.json();
  const api = '/api/games/' + gameId;
  const gamePhones: BrowserContext[] = [];
  for (const name of NAMES.slice(0, roles.length)) {
    const phone = await browser.newContext({ hasTouch:true,viewport: { width: 390, height: 844 } });
    contexts.push(phone);
    gamePhones.push(phone);
    await expect(await phone.request.post('/api/join', { data: { roomCode, player: { newName: name } } })).toBeOK();
  }
  const view = await st.get(api + '/st');
  await expect(view).toBeOK();
  const { seats } = await view.json();
  await expect(await st.post(api + '/st/setup', { data: {
    assignments: seats.map((seat: { id: string }, index: number) => ({ seatId: seat.id, characterId: roles[index] })),
    bluffs, drunkShownCharacterId: null, redHerringSeatId: null,
  } })).toBeOK();
  await expect(await st.post(api + '/st/start', { data: {} })).toBeOK();
  for (const phone of gamePhones) await expect(await phone.request.post(api + '/reveal')).toBeOK();
  return { api, gameId, roomCode, gamePhones };
}

const table = (page: Page) => page.getByRole('button', { name: 'Table', exact: true });
const seat = (page: Page, name: string) => page.getByRole('button', { name: new RegExp('^Guess role for ' + name + ', seat ') });
const picker = (page: Page) => page.getByRole('dialog', { name: /Guess Bo.s role/ });

test('a private seat guess survives reload and can be changed or cleared without changing drawings', async ({ browser, page }) => {
  const contexts: BrowserContext[] = [];
  try {
    const { api, gameId, roomCode, gamePhones } = await makeGame(browser, page.request, contexts, 'trouble-brewing');
    await expect(await page.request.post(api + '/st/dusk')).toBeOK();
    await understandAllByApi(page.request, api);
    await expect(await page.request.post(api + '/st/dawn')).toBeOK();
    for (const phone of gamePhones) await expect(await phone.request.post(api + '/reveal')).toBeOK();
    const ann = await gamePhones[0].newPage();
    const cy = await gamePhones[2].newPage();
    const sent: string[] = [];
    ann.on('request', request => sent.push(new URL(request.url()).pathname + ' ' + (request.postData() ?? '')));
    await ann.goto('/play/' + gameId);
    await table(ann).click();
    await expect(seat(ann, 'Bo')).toBeVisible({ timeout: 6000 });
    await seat(ann, 'Bo').click();
    await picker(ann).getByRole('searchbox', { name: 'Find a role' }).fill('monk');
    await picker(ann).getByRole('button', { name: 'Monk', exact: true }).click();
    await expect(picker(ann)).toHaveCount(0);
    await expect(seat(ann, 'Bo')).toHaveAccessibleName(/your guess: Monk/i);
    await expect(ann.locator('[data-seat="2"] image')).toHaveAttribute('href', /\/trouble-brewing\.svg#monk$/);

    await cy.goto('/play/' + gameId);
    await table(cy).click();
    await expect(seat(cy, 'Bo')).not.toHaveAccessibleName(/your guess/i);
    await expect(cy.locator('[data-seat="2"] image')).toHaveCount(0);
    await page.goto('/table/' + roomCode);
    await expect(page.locator('[data-seat="2"]')).toBeVisible();
    await expect(page.locator('[data-seat="2"] image')).toHaveCount(0);

    await ann.reload();
    await table(ann).click();
    await expect(seat(ann, 'Bo')).toHaveAccessibleName(/your guess: Monk/i);
    const draw = ann.getByRole('button', { name: 'Draw', exact: true });
    await draw.click();
    await expect(draw).toHaveAttribute('aria-pressed', 'true');
    const ring = await ann.locator('[data-seat="2"] circle').first().boundingBox();
    expect(ring).not.toBeNull();
    const x = ring!.x + ring!.width / 2, y = ring!.y + ring!.height / 2;
    await ann.mouse.move(x, y);
    await ann.mouse.down();
    await ann.mouse.move(x - 16, y + 14, { steps: 4 });
    await ann.mouse.up();
    await expect(ann.locator('[data-drawing-stroke]')).toHaveCount(1);
    await expect(picker(ann)).toHaveCount(0);
    await ann.mouse.dblclick(x,y);
    await expect(picker(ann)).toBeVisible();
    await picker(ann).getByRole('button',{name:'Monk',exact:true}).click();
    await expect(ann.locator('[data-drawing-stroke]')).toHaveCount(1);
    await ann.setViewportSize({width:1180,height:820});
    const circle=ann.locator('[data-seat="2"] circle').first();
    await circle.scrollIntoViewIfNeeded();
    await ann.evaluate(()=>document.fonts.ready);
    await ann.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const edge=(await circle.boundingBox())!;
    for(let i=0;i<2;i++) await ann.touchscreen.tap(edge.x+edge.width/2,edge.y+edge.height/2);
    await expect(picker(ann)).toBeVisible();
    await picker(ann).getByRole('button',{name:'Monk',exact:true}).click();
    await ann.getByLabel('Guess a role',{exact:true}).selectOption('2');
    await expect(picker(ann)).toBeVisible();
    await picker(ann).getByRole('button',{name:'Monk',exact:true}).click();
    await ann.getByRole('button',{name:'Hide ink & guesses'}).scrollIntoViewIfNeeded();
    await ann.screenshot({path:test.info().outputPath('landscape-private.png')});
    await ann.getByRole('button',{name:'Hide ink & guesses'}).click();
    await expect(ann.locator('[data-drawing-stroke],[data-seat] image,[data-seat] title,[data-seat][aria-label]')).toHaveCount(0);
    expect(await ann.locator('[data-table-sheet]').innerHTML()).not.toMatch(/monk|your guess/i);
    await ann.screenshot({path:test.info().outputPath('landscape-concealed.png')});
    await ann.reload();
    await table(ann).click();
    await expect(ann.locator('[data-seat] image,[data-drawing-stroke]')).toHaveCount(0);
    await ann.getByRole('button',{name:'Show private notes'}).click();
    await expect(ann.locator('[data-drawing-stroke]')).toHaveCount(1);
    await expect(seat(ann,'Bo')).toHaveAccessibleName(/your guess: Monk/i);
    await ann.setViewportSize({width:390,height:844});

    await seat(ann, 'Bo').click();
    await picker(ann).getByRole('button', { name: 'Poisoner', exact: true }).click();
    await expect(seat(ann, 'Bo')).toHaveAccessibleName(/your guess: Poisoner/i);
    await seat(ann, 'Bo').click();
    await picker(ann).getByRole('button', { name: 'Clear guess', exact: true }).click();
    await expect(seat(ann, 'Bo')).not.toHaveAccessibleName(/your guess/i);
    await expect(ann.locator('[data-drawing-stroke]')).toHaveCount(1);
    await ann.reload();
    await table(ann).click();
    await expect(seat(ann, 'Bo')).not.toHaveAccessibleName(/your guess/i);
    await expect(ann.locator('[data-drawing-stroke]')).toHaveCount(1);
    expect(sent.some(request => /monk|poisoner/i.test(request))).toBe(false);
  } finally {
    for (const context of contexts) await context.close();
  }
});

const checks = [
  { scriptId: 'bad-moon-rising', name: 'Grandmother', icon: 'grandmother' },
  { scriptId: 'sects-and-violets', name: 'Snake Charmer', icon: 'snakecharmer' },
] as const;

for (const { scriptId, name, icon } of checks) {
  test(`the private table offers ${scriptId} roles during the night`, async ({ browser, page }) => {
    const contexts: BrowserContext[] = [];
    try {
      const { gameId, gamePhones } = await makeGame(browser, page.request, contexts, scriptId);
      const ann = await gamePhones[0].newPage();
      await ann.goto('/play/' + gameId);
      await table(ann).click();
      await expect(ann.getByRole('button', { name: 'Draw', exact: true })).toBeDisabled();
      await expect(seat(ann, 'Bo')).toBeVisible({ timeout: 6000 });
      await seat(ann, 'Bo').click();
      await expect(picker(ann).getByRole('button', { name: 'Monk', exact: true })).toHaveCount(0);
      await picker(ann).getByRole('button', { name, exact: true }).click();
      await expect(ann.locator('[data-seat="2"] image')).toHaveAttribute('href', `/role-icons/${scriptId}.svg#${icon}`);
    } finally {
      for (const context of contexts) await context.close();
    }
  });
}
