// Complete Bad Moon Rising games with explicit choices for the golden master.
import { addNomination, dayView, execute, setVotes } from '@/server/day';
import type { Db } from '@/server/db';
import { endGame, winSuggestion, type WinSuggestion } from '@/server/endGame';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, type NightRowCharacter } from '@/server/nightSt';
import { startedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { confirmStep } from '@/server/steps';

async function play(db: Db, characters: string[], options: Parameters<typeof startedGame>[2] = {}) {
  const { gameId, seats, seatOf } = await startedGame(db, characters, { ...options, scriptId: 'bad-moon-rising' });
  const id = (character: string) => seatOf(character).id;
  return {
    gameId, id,
    night: () => openNight(db, gameId),
    day: () => dayView(db, gameId),
    async dawn() {
      await dawn(db, gameId);
      for (const seat of seats) await revealNext(db, seat);
    },
    async choose(who: string, ...targets: string[]) {
      const seat = seatOf(who);
      const prompt = await openPrompt(db, seat);
      if (!prompt) throw new Error(`No open prompt for ${who}`);
      await submitPrompt(db, seat, { promptId: prompt.promptId, targetSeatIds: targets.map(id) });
      return prompt;
    },
    async confirm(who: string, drunk?: string) {
      const row = (await nightView(db, gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.seatId === id(who));
      if (!row?.step) throw new Error(`No step to confirm for ${who}`);
      const result = row.step.prefill;
      if (drunk) result.effects = result.effects.map(e => e.effect === 'drunk' ? { ...e, seatId: id(drunk) } : e);
      await confirmStep(db, gameId, { seatId: id(who), result });
      return result;
    },
    async executeOn(by: string, of: string) {
      const { nominationId } = await addNomination(db, gameId, id(by), id(of));
      const day = (await dayView(db, gameId))!;
      await setVotes(db, gameId, nominationId, { count: day.aliveCount });
      await execute(db, gameId, nominationId, { scarletWomanTakesOver: false });
    },
    async end(expected: WinSuggestion) {
      expect((await winSuggestion(db, gameId)).win).toEqual(expected);
      await endGame(db, gameId, { winningTeam: expected.team, winReason: expected.reason, notes: null });
      return gameId;
    },
  };
}

/** The Lunatic's choice is shown to the Demon. The Godfather kills after the Lunatic's execution. */
export async function lunaticAndGodfather(db: Db): Promise<string> {
  const p = await play(db, ['gossip', 'innkeeper', 'courtier', 'sailor', 'lunatic', 'godfather', 'pukka'], {
    drunkShown: 'pukka',
    fakeDemonInfo: seats => ({
      [seats[4].id]: { type: 'demon_info', minionSeatIds: [seats[1].id], bluffIds: ['gambler', 'pacifist', 'tinker'] },
    }),
  });
  await p.night();
  await p.choose('lunatic', 'gossip');
  expect((await p.choose('pukka', 'courtier')).header).toContain('The Lunatic chose P1');
  await p.confirm('pukka');
  await p.dawn();
  await p.executeOn('gossip', 'lunatic');
  await p.night();
  await p.choose('pukka', 'innkeeper');
  await p.confirm('pukka');
  await p.choose('godfather', 'gossip');
  expect((await p.confirm('godfather')).deaths).toEqual([{ seatId: p.id('gossip'), cause: 'ability' }]);
  await p.dawn();
  expect(new Set((await p.day())?.diedLastNightSeatIds)).toEqual(new Set([p.id('gossip'), p.id('courtier')]));
  await p.executeOn('innkeeper', 'pukka');
  return p.end({ team: 'good', reason: 'demon_executed' });
}

/** The Innkeeper saves the Pukka's first victim, so the Fool still survives a later execution. */
export async function pukkaInnkeeperFool(db: Db): Promise<string> {
  const p = await play(db, ['fool', 'innkeeper', 'gossip', 'sailor', 'courtier', 'devilsadvocate', 'pukka']);
  await p.night();
  await p.choose('pukka', 'fool');
  await p.confirm('pukka');
  await p.dawn();
  await p.night();
  await p.choose('innkeeper', 'fool', 'courtier');
  await p.confirm('innkeeper', 'courtier');
  await p.choose('pukka', 'gossip');
  expect(await p.confirm('pukka')).toMatchObject({ blockedBy: 'innkeeper', deaths: [] });
  await p.dawn();
  await p.executeOn('innkeeper', 'fool');
  expect((await p.day())?.survivedExecutionSeatId).toBe(p.id('fool'));
  await p.night();
  await p.choose('pukka', 'devilsadvocate');
  await p.confirm('pukka');
  await p.dawn();
  expect((await p.day())?.diedLastNightSeatIds).toEqual([p.id('gossip')]);
  await p.executeOn('innkeeper', 'pukka');
  return p.end({ team: 'good', reason: 'demon_executed' });
}

/** Only the second execution of the Zombuul triggers the Mastermind. Good waits out the extra day. */
export async function zombuulAndMastermind(db: Db): Promise<string> {
  const p = await play(db, ['gossip', 'innkeeper', 'chambermaid', 'exorcist', 'fool', 'mastermind', 'zombuul']);
  await p.night();
  await p.dawn();
  await p.executeOn('gossip', 'zombuul');
  expect((await p.day())?.extraDay).toBeNull();
  await p.night();
  await p.dawn();
  await p.executeOn('gossip', 'zombuul');
  expect((await p.day())?.extraDay).toEqual({ endsOnPhase: 'D3' });
  await p.night();
  await p.dawn();
  return p.end({ team: 'good', reason: 'mastermind_no_execution' });
}
