import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import type { StView } from '../src/server/stView';
import { expectCharacterPdf } from './characterPdf';
import { understandAll } from './night';

// At seven players the Godfather adds the Lunatic. Ed sees Shabaloth and Gus is the real Demon.
const CAST = [
  { name: 'Ann', characterId: 'sailor', shown: 'Sailor' },
  { name: 'Bo', characterId: 'innkeeper', shown: 'Innkeeper' },
  { name: 'Cy', characterId: 'gossip', shown: 'Gossip' },
  { name: 'Di', characterId: 'pacifist', shown: 'Pacifist' },
  { name: 'Ed', characterId: 'lunatic', shown: 'Shabaloth' },
  { name: 'Flo', characterId: 'godfather', shown: 'Godfather' },
  { name: 'Gus', characterId: 'pukka', shown: 'Pukka' },
] as const;

const tap = (phone: Page) => phone.getByRole('button', { name: 'Tap to reveal', exact: true });
const waiting = (phone: Page) => phone.getByText('Waiting for the Storyteller…', { exact: true });

async function revealCard(phone: Page, role?: string) {
  await tap(phone).click();
  if (role) await expect(phone.getByText(role, { exact: true })).toBeVisible();
  await phone.getByRole('button', { name: /^Got it/ }).click();
  await expect(waiting(phone)).toBeVisible();
}

async function submitChoice(phone: Page, ...players: string[]) {
  const list = phone.getByRole('list', { name: 'Players', exact: true });
  for (const name of players) await list.getByRole('button', { name: new RegExp(`\\b${name}\\b`) }).click();
  await phone.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(waiting(phone)).toBeVisible();
}

async function confirmAction(page: Page, label: string, question: string | RegExp) {
  await page.getByRole('button', { name: label, exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(question);
  await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
}

async function confirmStep(row: Locator, effect: string) {
  await row.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(row.getByText('Confirmed', { exact: true })).toBeVisible();
  await expect(row.getByText(effect, { exact: true })).toBeVisible();
}

async function putOnBlock(page: Page, by: string, nominee: string, count: number) {
  await page.getByRole('combobox', { name: 'Nominator', exact: true }).selectOption({ label: by });
  await page.getByRole('combobox', { name: 'Nominee', exact: true }).selectOption({ label: nominee });
  await page.getByRole('button', { name: 'Nominate', exact: true }).click();
  const row = page.getByRole('listitem').filter({ hasText: `${by} → ${nominee}` });
  for (let votes = 1; votes <= count; votes++) {
    await row.getByRole('button', { name: 'One vote more', exact: true }).click();
    await expect(row.getByText(String(votes), { exact: true })).toBeVisible();
  }
  await expect(row.getByText('On the block', { exact: true })).toBeVisible();
  return row;
}

test('a seven-player Bad Moon Rising game ends with good winning', async ({ browser, page: stPage }) => {
  const phoneContexts: BrowserContext[] = [];
  try {
    await stPage.goto('/st');
    await stPage.getByLabel('Group name').fill('Bad Moon Rising release test');
    await stPage.getByRole('button', { name: 'Create group', exact: true }).click();
    const script = stPage.getByLabel('Script', { exact: true });
    await expect(script.locator('option[value="bad-moon-rising"]')).toHaveCount(1);
    await script.selectOption({ label: 'Bad Moon Rising' });
    await expect(stPage.getByLabel('Practice game (left out of stats)')).not.toBeChecked();
    await stPage.getByLabel('Your name (Storyteller)').fill('Storyteller');
    await stPage.getByRole('button', { name: 'Create game', exact: true }).click();
    await stPage.waitForURL(/\/st\/[0-9a-f-]{36}$/);
    const gameId = new URL(stPage.url()).pathname.split('/').at(-1)!;
    const stPath = `/api/games/${gameId}/st`;
    const stView = async (): Promise<StView> => {
      const r = await stPage.request.get(stPath);
      await expect(r).toBeOK();
      return r.json();
    };
    const { game } = await stView();
    expect(game).toMatchObject({ playerCount: 7, scriptId: 'bad-moon-rising', isPractice: false });

    const phones: Record<string, Page> = {};
    for (const { name } of CAST) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      phoneContexts.push(context);
      await expect(await context.request.post('/api/join', { data: { roomCode: game.roomCode, player: { newName: name } } })).toBeOK();
      const phone = await context.newPage();
      await phone.goto(`/play/${gameId}`);
      phones[name] = phone;
    }
    await expect(stPage.getByText('7 / 7 seated', { exact: true })).toBeVisible();

    // Arrange the cast with the authenticated setup API, then play each turn on the screens.
    const { seats } = await stView();
    const seatId = (name: string) => seats.find(s => s.displayName === name)!.id;
    await expect(await stPage.request.post(`${stPath}/setup`, { data: {
      assignments: CAST.map(({ name, characterId }) => ({ seatId: seatId(name), characterId })),
      bluffs: ['courtier', 'professor', 'chambermaid'],
      drunkShownCharacterId: 'shabaloth',
      redHerringSeatId: null,
    } })).toBeOK();
    await expect(await stPage.request.post(`${stPath}/start`, { data: {
      fakeDemonInfo: { [seatId('Ed')]: { type: 'demon_info', minionSeatIds: [seatId('Bo')], bluffIds: ['courtier', 'gambler', 'fool'] } },
    } })).toBeOK();
    for (const { name, shown } of CAST) await revealCard(phones[name], shown);

    await expectCharacterPdf(phones.Ann, 'Bad Moon Rising',
      'https://img1.wsimg.com/blobby/go/6e24f0b1-27e8-4247-8677-8dc20ee179f9/Bad%20Moon%20Rising%20script%20only.pdf', {
        name: "Devil's Advocate", scriptSize: 25,
        scriptId: 'bad-moon-rising', travellerEdition: 'bmr',
      });

    const row = (who: string) => stPage.getByRole('listitem').filter({ hasText: who });
    const sailor = row('Sailor · Ann');
    const innkeeper = row('Innkeeper · Bo');
    const pukka = row('Pukka · Gus');
    const dusk = () => confirmAction(stPage, 'Dusk: send prompts', /^Dusk:/);
    const dawn = async (day: number) => {
      await understandAll(stPage);
      await confirmAction(stPage, 'Dawn', /^Dawn/);
      await expect(stPage.getByRole('heading', { name: `Day ${day}`, exact: true }).first()).toBeVisible();
      for (const phone of Object.values(phones)) {
        await expect(phone.getByText(`Day ${day}`, { exact: true })).toBeVisible();
        await revealCard(phone);
      }
    };

    // On night 1 the Sailor drinks with Bo and the Pukka poisons Flo.
    await dusk();
    await tap(phones.Ann).click();
    await submitChoice(phones.Ann, 'Bo');
    await confirmStep(sailor, 'Bo is drunk until dusk.');
    await tap(phones.Gus).click();
    await submitChoice(phones.Gus, 'Flo');
    await confirmStep(pukka, 'Flo is poisoned until the end of night 2.');
    await dawn(1);

    // Cy's statement is false. The Pacifist keeps Cy alive when the town executes them.
    const gossip = stPage.getByRole('combobox', { name: 'Gossip statement', exact: true });
    await gossip.selectOption({ label: 'False' });
    await expect(gossip).toHaveValue('gossip_false');
    const cyNomination = await putOnBlock(stPage, 'Di', 'Cy', 4);
    await expect(stPage.getByRole('button', { name: 'Execute Cy', exact: true })).toBeDisabled();
    await stPage.getByRole('combobox', { name: 'Execution outcome', exact: true }).selectOption({ label: 'Survives' });
    await confirmAction(stPage, 'Execute Cy', 'Execute Cy?');
    await expect(cyNomination.getByText('executed, survived', { exact: true })).toBeVisible();
    await expect(stPage.getByText('7 alive · Votes needed: 4', { exact: true })).toBeVisible();

    // On night 2 the Pukka's prompt waits for the Lunatic until the Storyteller releases it.
    await dusk();
    const release = stPage.getByRole('button', { name: 'Release the Demon’s prompt', exact: true });
    await expect(pukka).toContainText('Gus’s prompt is hidden until Ed (the Lunatic) has chosen.');
    await expect(stPage.getByRole('button', { name: 'Dawn', exact: true })).toHaveCount(0);
    await expect(phones.Gus.getByText('Night 2', { exact: true })).toBeVisible();
    await expect(waiting(phones.Gus)).toBeVisible();
    await expect(tap(phones.Gus)).toHaveCount(0);

    await tap(phones.Ann).click();
    await submitChoice(phones.Ann, 'Cy');
    await confirmStep(sailor, 'Cy is drunk until dusk.');
    await tap(phones.Bo).click();
    await submitChoice(phones.Bo, 'Ann', 'Ed');
    await innkeeper.getByRole('radio', { name: 'Ed', exact: true }).check();
    await confirmStep(innkeeper, 'Ed is drunk until dusk.');
    await expect(innkeeper.getByText('Ann cannot die tonight.', { exact: true })).toBeVisible();

    await release.click();
    await expect(release).toHaveCount(0);
    const demon = phones.Gus;
    await tap(demon).click();
    await expect(demon.getByText('The Lunatic has not chosen', { exact: true })).toBeVisible();
    const target = demon.getByRole('list', { name: 'Players' }).getByRole('button', { name: /\bDi\b/ });
    await target.click();

    // A role reminder is ready to reveal behind the Pukka's already-open question.
    await expect(await stPage.request.post(stPath + '/resend-role', { data: { seatId: seatId('Gus') } })).toBeOK();
    const pending = await demon.request.get('/api/games/' + gameId + '/me');
    await expect(pending).toBeOK();
    expect(await pending.json()).toMatchObject({ screen: 'reveal_ready' });

    await tap(phones.Ed).click();
    await submitChoice(phones.Ed, 'Ann', 'Cy');
    await expect(demon.getByText('The Lunatic chose Ann, Cy', { exact: true })).toBeVisible();
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    await demon.getByRole('button', { name: 'Confirm', exact: true }).click();
    await revealCard(demon, 'Pukka');
    // Wait for the Storyteller to show the new choice before confirming the Pukka step.
    await expect(pukka.getByText('Di is poisoned until the end of night 3.', { exact: true })).toBeVisible();
    await confirmStep(pukka, 'Flo dies.');
    await dawn(2);
    await expect(stPage.getByText('Died last night: Flo', { exact: true })).toBeVisible();
    await expect(phones.Flo.getByText('You are dead · ghost vote ready', { exact: true })).toBeVisible();

    // The real Demon is executed and the Storyteller confirms the suggested good win.
    await putOnBlock(stPage, 'Cy', 'Gus', 3);
    await confirmAction(stPage, 'Execute Gus', 'Execute Gus?');
    await expect(stPage.getByRole('radio', { name: 'Good wins: the Demon was executed', exact: true })).toBeChecked();
    await confirmAction(stPage, 'End game', 'End the game: Good wins?');
    await expect(stPage.getByText('The Demon was executed', { exact: true })).toBeVisible();
    for (const phone of Object.values(phones)) {
      await expect(phone.getByRole('heading', { name: 'Game over', exact: true })).toBeVisible();
      await expect(phone.getByText('Good wins', { exact: true })).toBeVisible();
    }
  } finally {
    await Promise.all(phoneContexts.map(context => context.close()));
  }
});

test('an open night question is covered again when a revival changes it', async ({ browser, page: stPage }) => {
  const cast = [
    { name: 'Ann', characterId: 'chambermaid' },
    { name: 'Bea', characterId: 'professor' },
    { name: 'Cy', characterId: 'gossip' },
    { name: 'Di', characterId: 'exorcist' },
    { name: 'Ed', characterId: 'innkeeper' },
    { name: 'Flo', characterId: 'mastermind' },
    { name: 'Gus', characterId: 'shabaloth' },
  ];
  const contexts = new Map<string, BrowserContext>();
  try {
    const group = await stPage.request.post('/api/groups', { data: { name: 'Revival browser check' } });
    await expect(group).toBeOK();
    const { groupCode } = await group.json();
    const game = await stPage.request.post('/api/games', { data: {
      groupCode, playerCount: cast.length, scriptId: 'bad-moon-rising',
      storyteller: { newName: 'Storyteller' }, isPractice: false,
    } });
    await expect(game).toBeOK();
    const { gameId, roomCode } = await game.json();
    const api = '/api/games/' + gameId;
    const stPath = api + '/st';
    for (const { name } of cast) {
      const context = await browser.newContext();
      contexts.set(name, context);
      await expect(await context.request.post('/api/join', { data: { roomCode, player: { newName: name } } })).toBeOK();
    }
    const view = await stPage.request.get(stPath);
    await expect(view).toBeOK();
    const { seats }: StView = await view.json();
    const seatId = (name: string) => seats.find(seat => seat.displayName === name)!.id;
    await expect(await stPage.request.post(stPath + '/setup', { data: {
      assignments: cast.map(({ name, characterId }) => ({ seatId: seatId(name), characterId })),
      bluffs: ['courtier', 'gambler', 'fool'], drunkShownCharacterId: null, redHerringSeatId: null,
    } })).toBeOK();
    await expect(await stPage.request.post(stPath + '/start', { data: {} })).toBeOK();
    for (const context of contexts.values()) await expect(await context.request.post(api + '/reveal')).toBeOK();

    await stPage.goto('/st/' + gameId);
    await confirmAction(stPage, 'Dusk: send prompts', /^Dusk:/);
    await understandAll(stPage);
    await confirmAction(stPage, 'Dawn', /^Dawn/);
    await putOnBlock(stPage, 'Cy', 'Ann', 4);
    await confirmAction(stPage, 'Execute Ann', 'Execute Ann?');

    const chambermaid = await contexts.get('Ann')!.newPage();
    await chambermaid.goto('/play/' + gameId);
    await revealCard(chambermaid);
    await confirmAction(stPage, 'Dusk: send prompts', /^Dusk:/);
    await tap(chambermaid).click();
    const decoy = chambermaid.getByRole('heading', { name: 'Pick the player you suspect most', exact: true });
    const realPrompt = chambermaid.getByRole('heading', { name: 'Choose two players to check on', exact: true });
    await expect(decoy).toBeVisible();

    const professor = contexts.get('Bea')!.request;
    const current = await professor.get(api + '/prompt');
    await expect(current).toBeOK();
    const { prompt } = await current.json();
    await expect(await professor.post(api + '/prompt', { data: { promptId: prompt.promptId, targetSeatIds: [seatId('Ann')] } })).toBeOK();

    const step = stPage.getByRole('listitem').filter({ hasText: 'Professor · Bea' });
    await step.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(step.getByText('Confirmed', { exact: true })).toBeVisible();
    await expect(tap(chambermaid)).toBeVisible();
    await expect(realPrompt).toHaveCount(0);
    await tap(chambermaid).click();
    await expect(realPrompt).toBeVisible();

    await step.getByRole('button', { name: 'Reopen', exact: true }).click();
    await stPage.getByRole('alertdialog').getByRole('button', { name: 'Yes', exact: true }).click();
    await expect(tap(chambermaid)).toBeVisible();
    await tap(chambermaid).click();
    await expect(decoy).toBeVisible();
  } finally {
    await Promise.all(Array.from(contexts.values(), context => context.close()));
  }
});
