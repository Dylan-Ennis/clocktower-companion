import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { StView } from '../src/server/stView';
import type { PromptView } from '../src/server/nightPhone';
import { understandAllByApi } from './night';

const configs = [
  { script: 'trouble-brewing', cast: ['chef', 'empath', 'monk', 'poisoner', 'imp'], type: 'bureaucrat' },
  { script: 'bad-moon-rising', cast: ['sailor', 'innkeeper', 'fool', 'devilsadvocate', 'pukka'], type: 'matron' },
  { script: 'sects-and-violets', cast: ['clockmaker', 'dreamer', 'seamstress', 'witch', 'nodashii'], type: 'harlot' },
] as const;

async function finishCards(phone: BrowserContext, gameId: string) {
  for (;;) {
    const response = await phone.request.post('/api/games/' + gameId + '/reveal');
    await expect(response).toBeOK();
    if (!(await response.json()).card) break;
  }
}

async function answerWaitingPrompt(phone: BrowserContext, gameId: string) {
  const url = '/api/games/' + gameId + '/prompt';
  const response = await phone.request.get(url);
  await expect(response).toBeOK();
  const { prompt } = await response.json() as { prompt: PromptView | null };
  if (!prompt) return;
  const picks = prompt.players.filter(s => (!s.isYou || prompt.allowSelf) && !prompt.notSeatIds.includes(s.seatId)
    && (prompt.targets === 'any' || s.alive === (prompt.targets === 'alive'))).slice(0, prompt.count);
  await expect(await phone.request.post(url, { data: {
    promptId: prompt.promptId, targetSeatIds: picks.map(s => s.seatId), characterId: prompt.characters?.[0]?.id ?? null,
  } })).toBeOK();
}

async function control(page: Page, role: string) {
  const heading = page.getByRole('heading', { name: role + ' · Nora', exact: true });
  await expect(heading).toBeVisible();
  return heading.locator('..');
}

for (const config of configs) {
  test(config.script + ' Traveller abilities work from the normal game screens', async ({ browser, page }) => {
    const group = await page.request.post('/api/groups', { data: { name: 'Traveller ability practice' } });
    await expect(group).toBeOK();
    const { groupCode } = await group.json();
    const created = await page.request.post('/api/games', { data: {
      groupCode, scriptId: config.script, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true,
    } });
    await expect(created).toBeOK();
    const { gameId, roomCode } = await created.json();
    const base = '/api/games/' + gameId + '/st';
    const read = async (): Promise<StView> => (await page.request.get(base)).json();
    const st = async (action: string, data: object = {}) => {
      if (action === 'dawn') await understandAllByApi(page.request, base.replace(/\/st$/, ''));
      const response = await page.request.post(base + '/' + action, { data });
      await expect(response).toBeOK();
      return response.json();
    };
    const contexts = await Promise.all([browser.newContext({ viewport: { width: 390, height: 844 } }), browser.newContext({ viewport: { width: 390, height: 844 } })]);
    const [visitor, regular] = contexts;
    try {
      for (let i = 0; i < config.cast.length; i++) {
        const requester = i === 0 ? regular.request : page.request;
        await expect(await requester.post('/api/join', { data: { roomCode, player: { newName: 'P' + (i + 1) } } })).toBeOK();
      }
      const { seats } = await read();
      await st('setup', {
        assignments: seats.map((seat, i) => ({ seatId: seat.id, characterId: config.cast[i] })),
        bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null,
      });
      await st('start');
      const added = await st('travellers', { action: 'add', playerName: 'Nora', travellerType: config.type, alignment: 'good' });
      const traveller = (await read()).seats.find(s => s.id === added.seatId)!;
      await expect(await visitor.request.post('/api/join', { data: { roomCode, player: { playerId: traveller.playerId } } })).toBeOK();
      await st('dusk');
      const phone = await visitor.newPage();
      await phone.goto('/play/' + gameId);
      await phone.getByRole('button', { name: 'Tap to reveal', exact: true }).click();
      const alignment = phone.getByText('You are Good.', { exact: true });
      await expect(alignment).toBeVisible();
      await expect(alignment).toHaveClass(/\bborder-emerald-400\/60\b/);
      await phone.getByRole('button', { name: /^Got it/ }).click();
      if (config.type !== 'bureaucrat') {
        await st('dawn');
        if (config.type === 'harlot') await st('dusk');
      }
      await Promise.all(contexts.map(phone => finishCards(phone, gameId)));
      await Promise.all(contexts.map(phone => answerWaitingPrompt(phone, gameId)));
      await page.goto('/st/' + gameId);

      if (config.type === 'bureaucrat') {
        await phone.getByRole('button', { name: 'Traveller action', exact: true }).click();
        await phone.getByLabel('Choose a player').selectOption({ label: 'P1' });
        await phone.getByRole('button', { name: 'Confirm choice' }).click();
        await expect((await control(page, 'Bureaucrat')).getByText('Choice saved.')).toBeVisible();
        await st('dawn');
        await st('logging', { level: 'full' });
        const nomination = await st('nominate', { nominatorSeatId: seats[1].id, nomineeSeatId: seats[3].id });
        await st('votes', { nominationId: nomination.nominationId, yesSeatIds: [seats[0].id] });
        expect((await read()).day?.nominations[0].voteCount).toBe(3);
        await page.reload();
        await expect(page.getByText('3 yes · 3 needed', { exact: true })).toBeVisible();
      } else if (config.type === 'matron') {
        const panel = await control(page, 'Matron');
        await panel.getByLabel('Swap 1, player 1').selectOption({ label: 'P1' });
        await panel.getByLabel('Swap 1, player 2').selectOption({ label: 'P2' });
        await panel.getByRole('button', { name: 'Swap seats', exact: true }).click();
        await expect(panel.getByText('Today’s swaps are saved.')).toBeVisible();
        expect((await read()).seats.slice(0, 2).map(seat => seat.displayName)).toEqual(['P2', 'P1']);
      } else {
        const panel = await control(page, 'Harlot');
        await panel.getByLabel('Choose a player').selectOption({ label: 'P1' });
        await panel.getByRole('button', { name: 'Ask for consent' }).click();
        await expect(panel.getByText('Waiting for P1 to answer.')).toBeVisible();
        const recipient = await regular.newPage();
        await recipient.goto('/play/' + gameId);
        await recipient.getByRole('button', { name: 'Tap to reveal', exact: true }).click();
        await expect(recipient.getByText(/The Harlot chose you/)).toBeVisible();
        await recipient.getByRole('button', { name: /^Got it/ }).click();
        await recipient.getByRole('button', { name: 'Traveller action', exact: true }).click();
        await recipient.getByRole('button', { name: 'Accept', exact: true }).click();
        await panel.getByRole('button', { name: 'Reveal character', exact: true }).click();
        await expect(panel.getByText('Tonight’s choice is resolved.')).toBeVisible();
        await phone.getByRole('button', { name: 'Tap to reveal', exact: true }).click();
        await expect(phone.getByText('P1 is the Clockmaker.', { exact: true })).toBeVisible();
      }
    } finally {
      await Promise.all(contexts.map(c => c.close()));
    }
  });
}
