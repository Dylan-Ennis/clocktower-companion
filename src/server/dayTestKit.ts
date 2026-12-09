// Test helper for the day: an 11-player game (7/1/2/1) taken to a day phase.
import type { Db } from '@/server/db';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';

export const DAY_GAME = ['washerwoman', 'slayer', 'virgin', 'chef', 'empath', 'mayor', 'soldier', 'saint', 'poisoner', 'scarletwoman', 'imp'];

/** Night 1 and its dawn: the game is on D1 with everyone alive and every dawn card seen. */
export async function toDay1(db: Db, characters = DAY_GAME, opts: { playMode?: 'in_person' | 'online' } = {}): Promise<StartedGame> {
  const g = await startedGame(db, characters, opts);
  await openNight(db, g.gameId);
  await dawn(db, g.gameId);
  for (const s of g.seats) await revealNext(db, s);
  return g;
}

/** On from D1 to D2, with the Imp killing `victim` on night 2. */
export async function toDay2(db: Db, g: StartedGame, victim: string): Promise<void> {
  await openNight(db, g.gameId);
  const imp = g.seatOf('imp');
  const p = (await openPrompt(db, imp))!;
  await submitPrompt(db, imp, { promptId: p.promptId, targetSeatIds: [g.seatOf(victim).id] });
  await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: g.seatOf(victim).id, newImpSeatId: null });
  await dawn(db, g.gameId);
  for (const s of g.seats) await revealNext(db, s);
}
