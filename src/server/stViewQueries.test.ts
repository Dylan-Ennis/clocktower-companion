// The Storyteller screen polls stView every few seconds; over a hosted database every query is a
// round trip, so the number of queries one refresh makes is pinned here.
import type { Db } from '@/server/db';
import { openNight } from '@/server/night';
import { startedGame } from '@/server/nightTestKit';
import { stView } from '@/server/stView';
import { createTestDb } from '@/server/testDb';

const FIFTEEN = [
  'washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'undertaker', 'monk', 'ravenkeeper',
  'butler', 'recluse', 'poisoner', 'spy', 'scarletwoman', 'imp',
];

function counting(db: Db): { db: Db; count: () => number } {
  let n = 0;
  const wrap = (inner: Db): Db => ({
    query: (sql, params) => { n++; return inner.query(sql, params); },
    transaction: fn => inner.transaction(tx => fn(wrap(tx))),
  });
  return { db: wrap(db), count: () => n };
}

describe('stView query count', () => {
  it('stays small on a 15-player night, whatever the number of info rows', async () => {
    const db = await createTestDb();
    const g = await startedGame(db, FIFTEEN);
    await openNight(db, g.gameId); // night 1: the most info rows (seven)

    const c = counting(db);
    const view = await stView(c.db, g.gameId);
    const infoRows = view.night!.rows.filter(r => r.kind === 'character' && r.info).length;
    expect(infoRows).toBeGreaterThanOrEqual(7);
    expect(c.count()).toBeLessThanOrEqual(25);
  });
});
