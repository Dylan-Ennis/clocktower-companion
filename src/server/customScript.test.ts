import { POST as draw } from '@/app/api/games/[gameId]/st/draw/route';
import { suggestInfo } from '@/lib/rules/info';
import { buildNightChecklist } from '@/lib/rules/nightChecklist';
import type { SetupDraft } from '@/lib/rules/validateSetup';
import type { Db } from '@/server/db';
import { createGame, joinGame, listSeats } from '@/server/games';
import { createGroup } from '@/server/groups';
import { cookieNames } from '@/server/http';
import { dawn, openNight } from '@/server/night';
import { loadInfoContext } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView } from '@/server/nightSt';
import { revealNext } from '@/server/phone';
import { changeGameScript, saveSetup, saveSetupDraft, startGame } from '@/server/setup';
import { confirmStep } from '@/server/steps';
import { stView } from '@/server/stView';
import { sendStorytellerMessage, storytellerThread } from '@/server/storytellerRulings';
import { tableView } from '@/server/table';
import { createTestDb } from '@/server/testDb';
import { applyTravellerAbility } from '@/server/travellerAbilities';
import { addTraveller } from '@/server/travellers';

let db: Db;
let groupId: string;

const assignment = ['sailor', 'artist', 'empath', 'drunk', 'lunatic', 'baron', 'pukka'];
const roster = [...assignment, 'monk', 'imp', 'chef', 'clockmaker', 'soldier', 'judge', 'barista'];

function game(scriptId = 'custom', customRoleIds?: string[]) {
  return createGame(db, {
    groupId, scriptId, playerCount: 7, storyteller: { newName: 'Storyteller' },
    isPractice: false, customRoleIds,
  });
}

beforeEach(async () => {
  db = await createTestDb();
  ({ groupId } = await createGroup(db, 'Mixed scripts'));
  (globalThis as { __ccDb?: Promise<Db> }).__ccDb = Promise.resolve(db);
});

afterEach(() => {
  delete (globalThis as { __ccDb?: Promise<Db> }).__ccDb;
});

it('uses a saved roster for draws and keeps it separate for different Custom games', async () => {
  await expect(game()).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await expect(game('custom', ['judge', 'madeup'])).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await expect(game('trouble-brewing', roster)).rejects.toMatchObject({ code: 'BAD_REQUEST' });

  const first = await game('custom', roster);
  const { id: storytellerId } = (await db.query<{ id: string }>("select id from players where display_name = 'Storyteller'")).rows[0];
  const second = await createGame(db, {
    groupId, scriptId: 'custom', playerCount: 5, storyteller: { playerId: storytellerId },
    isPractice: false, customRoleIds: ['undertaker', 'witch', 'fanggu', 'thief'],
  });
  expect((await stView(db, second.gameId)).characters.map(role => role.id).sort()).toEqual(['fanggu', 'undertaker', 'witch']);
  expect((await stView(db, first.gameId)).characters.map(role => role.id).sort()).toEqual(roster.filter(id => id !== 'judge' && id !== 'barista').sort());
  expect((await tableView(db, first.gameId)).customRoleIds?.slice().sort()).toEqual(roster.slice().sort());

  const response = await draw(new Request('http://test/draw', {
    method: 'POST', headers: { cookie: `${cookieNames.st(first.gameId)}=${first.stCode}` },
  }), { params: Promise.resolve({ gameId: first.gameId }) });
  expect(response.ok).toBe(true);
  const drawn = await response.json() as { characterIds: string[] };
  expect(drawn.characterIds).toHaveLength(7);
  expect(drawn.characterIds.every(id => roster.includes(id) && id !== 'judge' && id !== 'barista')).toBe(true);
});

it('keeps joined seats, preserves an unchanged draft, and clears assignments on a roster change', async () => {
  const g = await game('trouble-brewing');
  const seat = await joinGame(db, { roomCode: g.roomCode, player: { newName: 'Ari' } });
  await changeGameScript(db, g.gameId, 'custom', roster);
  const draft: SetupDraft = {
    scriptId: 'custom', characterIds: ['sailor', '', '', '', '', '', ''],
    bluffs: [], drunkShownCharacterId: null, redHerringSeatNumber: null,
  };
  await saveSetupDraft(db, g.gameId, draft);
  await changeGameScript(db, g.gameId, 'custom', roster.slice().reverse());
  expect((await stView(db, g.gameId)).setupDraft).toEqual(draft);
  await changeGameScript(db, g.gameId, 'custom', roster.filter(id => id !== 'sailor'));
  expect(await stView(db, g.gameId)).toMatchObject({ game: { roomCode: g.roomCode, status: 'lobby' }, seats: [{ id: seat.seatId }] });
  expect((await stView(db, g.gameId)).setupDraft).toBeUndefined();
  await expect(saveSetupDraft(db, g.gameId, draft)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
});

it('deals different shown roles to the Drunk and Lunatic and admits only chosen Travellers', async () => {
  const g = await game('custom', roster);
  for (const name of ['Ari', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gia']) {
    await joinGame(db, { roomCode: g.roomCode, player: { newName: name } });
  }
  const seats = await listSeats(db, g.gameId);
  await saveSetup(db, g.gameId, {
    assignments: assignment.map((characterId, index) => ({ characterId, seatId: seats[index].id })),
    drunkShownCharacterId: 'monk', lunaticShownCharacterId: 'imp',
    bluffs: ['chef', 'clockmaker', 'soldier'], redHerringSeatId: null,
  });
  await startGame(db, g.gameId);
  const { rows: reveal } = await db.query<{ shown_character_id: string }>(
    `select i.shown_character_id from info_given i join seats s on s.player_id = i.player_id and s.game_id = i.game_id
     where i.game_id = $1 and i.info_type = 'role' and s.seat_number in (4, 5) order by s.seat_number`, [g.gameId]);
  expect(reveal.map(card => card.shown_character_id)).toEqual(['monk', 'imp']);
  await expect(addTraveller(db, g.gameId, { travellerType: 'thief', alignment: 'evil', playerName: 'Una' }))
    .rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await addTraveller(db, g.gameId, { travellerType: 'barista', alignment: 'good', playerName: 'Una' });
  expect((await tableView(db, g.gameId)).seats.at(-1)).toMatchObject({ name: 'Una', travellerRole: 'Barista' });
  await expect(changeGameScript(db, g.gameId, 'custom', ['sailor', 'pukka']))
    .rejects.toMatchObject({ code: 'INVALID_STATE' });
});

it('uses the cross-edition order when a protector and Demon come from different scripts', () => {
  const seats = ['pukka', 'monk', 'dreamer'].map(characterId => ({
    seatId: characterId, characterId, drunkShownCharacterId: null, aliveAtDusk: true,
  }));
  const steps = buildNightChecklist({ scriptId: 'custom', night: 2, playerCount: 7, seats,
    executedToday: false, becameDemonTodaySeatId: null });
  expect(steps.map(step => step.kind === 'character' ? step.characterId : step.kind))
    .toEqual(['dusk', 'monk', 'pukka', 'dreamer', 'dawn']);
});

it('resolves a Barista helping a Monk protect the Dreamer from the Shabaloth in one game', async () => {
  const cast = ['monk', 'dreamer', 'sailor', 'poisoner', 'shabaloth', 'chambermaid', 'mathematician'];
  const bluffs = ['chef', 'artist', 'clockmaker'];
  const mixed = await createGame(db, {
    groupId, scriptId: 'custom', customRoleIds: [...cast, ...bluffs, 'barista'], playerCount: cast.length,
    storyteller: { newName: 'Storyteller' }, isPractice: false,
  });
  const players = ['Monica', 'Dee', 'Sal', 'Pat', 'Shae', 'Cam', 'Morgan'];
  for (const name of players) await joinGame(db, { roomCode: mixed.roomCode, player: { newName: name } });
  const seats = await listSeats(db, mixed.gameId);
  const seat = (role: string) => seats[cast.indexOf(role)];
  await saveSetup(db, mixed.gameId, {
    assignments: cast.map((characterId, index) => ({ characterId, seatId: seats[index].id })),
    drunkShownCharacterId: null, bluffs, redHerringSeatId: null,
  });
  await startGame(db, mixed.gameId);
  for (const player of seats) await revealNext(db, player);
  await openNight(db, mixed.gameId);
  await dawn(db, mixed.gameId);
  for (const player of seats) await revealNext(db, player);
  const barista = await addTraveller(db, mixed.gameId, { playerName: 'Bea', travellerType: 'barista', alignment: 'good' });
  await openNight(db, mixed.gameId);

  const choose = async (role: string, ...targets: string[]) => {
    const prompt = await openPrompt(db, seat(role));
    expect(prompt).not.toBeNull();
    await submitPrompt(db, seat(role), { promptId: prompt!.promptId, targetSeatIds: targets.map(target => seat(target).id) });
  };
  await applyTravellerAbility(db, mixed.gameId, {
    kind: 'barista', seatId: barista.seatId, targetSeatId: seat('monk').id, mode: 'sober',
  });
  expect((await stView(db, mixed.gameId)).seats.find(player => player.id === seat('monk').id)?.baristaTruth).toBe(true);
  await choose('poisoner', 'monk');
  await choose('monk', 'dreamer');
  await choose('shabaloth', 'dreamer', 'poisoner');
  await choose('dreamer', 'shabaloth');
  await choose('chambermaid', 'monk', 'mathematician');
  const night = await nightView(db, mixed.gameId);
  const actions = night.rows.flatMap(row => row.kind === 'character' ? [row.actingAs] : []);
  expect(actions).toEqual(['sailor', 'poisoner', 'monk', 'shabaloth', 'dreamer', 'chambermaid', 'mathematician']);
  const kill = night.rows.find(row => row.kind === 'character' && row.actingAs === 'shabaloth');
  if (!kill || kill.kind !== 'character' || !kill.step) throw new Error('The Shabaloth must have a confirmable step');
  expect(kill.step.prefill.deaths.map(death => death.seatId)).toEqual([seat('poisoner').id]);
  await confirmStep(db, mixed.gameId, { seatId: seat('shabaloth').id, result: kill.step.prefill });
  const chambermaid = await loadInfoContext(db, mixed.gameId, 'N2', seat('chambermaid').id);
  expect(suggestInfo('chambermaid', chambermaid)).toEqual({ type: 'number', number: 2 });
  await sendStorytellerMessage(db, mixed.gameId, seat('dreamer').id, 'Shae is either the Sailor or the Shabaloth.', true);
  await dawn(db, mixed.gameId);
  expect(await storytellerThread(db, mixed.gameId, seat('dreamer').id)).toEqual([
    expect.objectContaining({ body: 'Shae is either the Sailor or the Shabaloth.', fromStoryteller: true }),
  ]);
  const table = await tableView(db, mixed.gameId);
  expect(table.phase).toBe('D2');
  expect(table.seats.find(player => player.name === 'Dee')?.dead).toBe(false);
  expect(table.seats.find(player => player.name === 'Pat')?.dead).toBe(true);
});
