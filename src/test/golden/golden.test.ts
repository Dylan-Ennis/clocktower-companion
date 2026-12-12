// Golden master: complete Trouble Brewing games, dumped to files. These files must never change
// while the rules engine is rewritten; a difference means the rewrite changed how the game plays.
import type { Db } from '@/server/db';
import { createTestDb } from '@/server/testDb';
import { dumpGame } from './dumpGame';
import { G1, G2, G3, G4, G5, G5b, G6, G7 } from './scenarios';

const scenarios: Record<string, (db: Db) => Promise<string>> = { G1, G2, G3, G4, G5, G5b, G6, G7 };

describe('golden master of Trouble Brewing games', () => {
  for (const [name, play] of Object.entries(scenarios)) {
    it(`${name} plays out as recorded`, async () => {
      const db = await createTestDb();
      await expect(JSON.stringify(await dumpGame(db, await play(db)), null, 2)).toMatchFileSnapshot(`./__snapshots__/${name}.json`);
    });
  }
});
