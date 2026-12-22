import { expect, test } from '@playwright/test';
import type { StView } from '../src/server/stView';

test('the Storyteller manages the lobby and live roster with the same room code', async ({ browser, page }) => {
  const group = await page.request.post('/api/groups', { data: { name: 'Player roster browser check' } });
  await expect(group).toBeOK();
  const { groupCode } = await group.json();
  const created = await page.request.post('/api/games', {
    data: { groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true },
  });
  await expect(created).toBeOK();
  const { gameId, roomCode } = await created.json();
  const stApi = `/api/games/${gameId}/st`;
  const tableApi = `/api/rooms/${roomCode}/table`;
  const meApi = `/api/games/${gameId}/me`;
  const cast = ['chef', 'empath', 'monk', 'poisoner', 'imp'];
  const player = await browser.newContext();
  try {
    await page.goto(`/st/${gameId}`);
    const count = page.getByLabel('Player count', { exact: true });
    await count.selectOption('6');
    await page.getByRole('button', { name: 'Update player count' }).click();
    await expect(page.getByText('0 / 6 seated', { exact: true })).toBeVisible();
    await count.selectOption('5');
    await page.getByRole('button', { name: 'Update player count' }).click();
    await expect(page.getByText('0 / 5 seated', { exact: true })).toBeVisible();

    const name = page.getByLabel('Player name', { exact: true });
    const addPlayer = page.getByRole('button', { name: 'Add player', exact: true });
    await name.fill('Rowan');
    await addPlayer.click();
    const rowanSeat = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Drag Rowan to a new seat' }) });
    await expect(rowanSeat.getByText('Ready to claim')).toBeVisible();
    await rowanSeat.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Yes', exact: true }).click();
    await expect(rowanSeat).toHaveCount(0);
    await name.fill('Rowan');
    await addPlayer.click();
    await expect(rowanSeat).toBeVisible();
    const { seats: lobbySeats } = await (await page.request.get(stApi)).json() as StView;
    const rowan = lobbySeats[0];
    await expect(await player.request.post('/api/join', { data: { roomCode, player: { playerId: rowan.playerId } } })).toBeOK();
    expect((await player.request.delete(stApi + '/players', { data: { seatId: rowan.id } })).status()).toBe(403);
    for (let i = 2; i <= cast.length; i++) {
      await expect(await page.request.post('/api/join', { data: { roomCode, player: { newName: `P${i}` } } })).toBeOK();
    }
    const { seats } = await (await page.request.get(stApi)).json() as StView;
    await expect(await page.request.post(stApi + '/setup', { data: {
      assignments: seats.map((seat, index) => ({ seatId: seat.id, characterId: cast[index] })),
      bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null,
    } })).toBeOK();
    for (const action of ['start', 'dusk']) {
      await expect(await page.request.post(stApi + '/' + action, { data: {} })).toBeOK();
    }
    const phone = await player.newPage();
    await phone.goto(`/play/${gameId}`);
    await expect(phone.getByRole('button', { name: 'Tap to reveal', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Remove Rowan', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Yes', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Return Rowan', exact: true })).toBeVisible();
    await expect(phone.getByText("This phone isn't seated in that game.", { exact: true })).toBeVisible();
    expect((await (await page.request.get(tableApi)).json()).seats.map((seat: { name: string }) => seat.name)).not.toContain('Rowan');

    await page.getByRole('button', { name: 'Return Rowan', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Remove Rowan', exact: true })).toBeVisible();
    expect((await player.request.get(meApi)).status()).toBe(403);
    await expect(await player.request.post('/api/join', { data: { roomCode, player: { playerId: rowan.playerId } } })).toBeOK();
    await expect(await player.request.get(meApi)).toBeOK();
    const restored = await (await page.request.get(stApi)).json() as StView;
    expect(restored.seats.find(seat => seat.id === rowan.id)).toMatchObject({ currentCharacterId: 'chef', seatNumber: 1 });

    await page.getByText('Add a Traveller', { exact: true }).click();
    await page.getByLabel('Player name', { exact: true }).fill('Nora');
    await page.getByRole('button', { name: 'Add Traveller', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Remove Nora', exact: true })).toBeVisible();
    expect((await (await page.request.get(tableApi)).json()).seats).toContainEqual(expect.objectContaining({
      name: 'Nora', travellerRole: 'Traveller',
    }));
  } finally {
    await player.close();
  }
});
