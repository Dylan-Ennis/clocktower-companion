// Complete games dumped to files, so a rules change that alters how they play will show up in a diff.
import { createTestDb } from '@/server/testDb';
import { lunaticAndGodfather, pukkaInnkeeperFool, zombuulAndMastermind } from './bmrScenarios';
import { dumpGame } from './dumpGame';
import { G1, G2, G3, G4, G5, G5b, G6, G7 } from './scenarios';

const suites = [
  ['Trouble Brewing', { G1, G2, G3, G4, G5, G5b, G6, G7 }],
  ['Bad Moon Rising', {
    'BMR-lunatic-godfather': lunaticAndGodfather,
    'BMR-pukka-innkeeper-fool': pukkaInnkeeperFool,
    'BMR-zombuul-mastermind': zombuulAndMastermind,
  }],
] as const;

describe.each(suites)('golden master of %s games', (_script, scenarios) => {
  for (const [name, play] of Object.entries(scenarios)) {
    it(`${name} plays out as recorded`, async () => {
      const db = await createTestDb();
      await expect(JSON.stringify(await dumpGame(db, await play(db)), null, 2)).toMatchFileSnapshot(`./__snapshots__/${name}.json`);
    });
  }
});
