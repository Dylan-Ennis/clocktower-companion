import { dayView } from '@/server/day';
import { listSeats } from '@/server/games';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { startedGame } from '@/server/nightTestKit';
import { confirmStep } from '@/server/steps';
import { createTestDb } from '@/server/testDb';

beforeAll(() => vi.stubEnv('ALLOW_UNRELEASED_SCRIPTS', '1'));
afterAll(() => vi.unstubAllEnvs());

it('clearing the new Pukka poison keeps the Innkeeper’s protection and leaves no poison behind', async () => {
  const db = await createTestDb();
  const { gameId, seatOf } = await startedGame(db, [
    'innkeeper', 'chambermaid', 'gossip', 'fool', 'sailor', 'assassin', 'pukka',
  ], { scriptId: 'bad-moon-rising' });
  const choose = async (characterId: string, ...targetCharacterIds: string[]) => {
    const seat = seatOf(characterId);
    const prompt = (await openPrompt(db, seat))!;
    await submitPrompt(db, seat, { promptId: prompt.promptId, targetSeatIds: targetCharacterIds.map(id => seatOf(id).id) });
  };
  const rowFor = async (characterId: string) => (await nightView(db, gameId)).rows.find(
    (r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === characterId,
  )!;
  const confirm = async (characterId: string) => {
    const { seatId, step } = await rowFor(characterId);
    await confirmStep(db, gameId, { seatId, result: step!.prefill });
  };

  await openNight(db, gameId);
  await choose('pukka', 'fool');
  await confirm('pukka');
  await dawn(db, gameId);

  await openNight(db, gameId);
  await choose('innkeeper', 'fool', 'chambermaid');
  await confirm('innkeeper');
  await choose('pukka', 'innkeeper');
  expect((await rowFor('pukka')).step!.prefill.deaths).toEqual([{ seatId: seatOf('fool').id, cause: 'demon_kill' }]);
  await confirm('pukka');

  await setPoisonOverride(db, gameId, seatOf('innkeeper').id, false);
  expect(await rowFor('pukka')).toMatchObject({
    submission: { targetSeatIds: [seatOf('innkeeper').id] },
    step: { outOfDate: true, prefill: { outcome: 'blocked', blockedBy: 'innkeeper', deaths: [], effects: [] } },
  });
  await confirm('pukka');
  await dawn(db, gameId);
  expect((await listSeats(db, gameId)).find(s => s.id === seatOf('fool').id)?.isAlive).toBe(true);
  expect((await dayView(db, gameId))!.impairedSeatIds).not.toContain(seatOf('innkeeper').id);

  await openNight(db, gameId);
  expect((await rowFor('pukka')).step).toBeNull();
});
