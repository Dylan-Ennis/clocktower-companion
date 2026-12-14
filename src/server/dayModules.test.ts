import { createTestDb } from '@/server/testDb';
import { addNomination, deleteNomination, execute, recordVirgin, setVotes, undoExecution } from '@/server/day';
import { toDay1 } from '@/server/dayTestKit';
import type { StartedGame } from '@/server/nightTestKit';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
const id = (c: string) => g.seatOf(c).id;
const nominate = async (by: string, of: string) => (await addNomination(db, g.gameId, id(by), id(of))).nominationId;
const characterOf = async (c: string) =>
  (await db.query<{ current_character_id: string }>('select current_character_id from seats where id = $1', [id(c)])).rows[0].current_character_id;

beforeEach(async () => {
  db = await createTestDb();
  g = await toDay1(db);
});

describe('day abilities through the character modules', () => {
  it("the Scarlet Woman's takeover becomes the dead Demon and is credited to her ability", async () => {
    const n = await nominate('chef', 'imp');
    await setVotes(db, g.gameId, n, { count: 6 });
    await execute(db, g.gameId, n, { scarletWomanTakesOver: true });
    const { rows } = await db.query(
      `select from_character_id, to_character_id, cause::text as cause, source_character_id from role_changes where game_id = $1`, [g.gameId]);
    expect(rows).toEqual([{ from_character_id: 'scarletwoman', to_character_id: 'imp', cause: 'scarlet_woman', source_character_id: 'scarletwoman' }]);
    expect(await characterOf('scarletwoman')).toBe('imp');

    await undoExecution(db, g.gameId, n);
    expect(await characterOf('scarletwoman')).toBe('scarletwoman');
    expect((await db.query('select 1 from role_changes where game_id = $1', [g.gameId])).rows).toHaveLength(0);
  });

  it("records the Virgin's nomination under her character, and deleting the nomination clears it", async () => {
    const n = await nominate('saint', 'virgin');
    await recordVirgin(db, g.gameId, n, false);
    const abilities = async () => (await db.query<{ character_id: string; result: string }>(
      'select character_id, result::text as result from day_abilities where game_id = $1', [g.gameId])).rows;
    expect(await abilities()).toEqual([{ character_id: 'virgin', result: 'no_effect' }]);
    await deleteNomination(db, g.gameId, n);
    expect(await abilities()).toEqual([]);
  });
});
