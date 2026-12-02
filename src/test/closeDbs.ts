// Closes and drops this test file's real-Postgres databases (npm run test:pg). No-op on PGlite.
import { closeTestDbs } from '@/server/testDb';

afterAll(async () => {
  await closeTestDbs();
});
