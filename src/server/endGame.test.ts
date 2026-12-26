import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DayPanel } from '@/app/st/[gameId]/DayPanel';
import { EndGamePanel } from '@/app/st/[gameId]/EndGamePanel';
import { ConfirmProvider } from '@/components/ui/Confirm';
import { getScript, registerScriptFile } from '@/lib/characters';
import { createTestDb } from '@/server/testDb';
import { addNomination, execute, markDeath, recordVirgin, setGhostVote, setVotes, undoDeath } from '@/server/day';
import { DAY_GAME, toDay1 } from '@/server/dayTestKit';
import { endGame, winSuggestion } from '@/server/endGame';
import { dawn, openNight } from '@/server/night';
import { sendInfo } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, nightView } from '@/server/nightSt';
import { phoneView, revealNext } from '@/server/phone';
import { confirmStep } from '@/server/steps';
import { stView, type StView } from '@/server/stView';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { setDayTimer } from '@/server/timer';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);
const id = (c: string) => g.seatOf(c).id;
const executeOnDay = async (by: string, of: string, survives?: boolean) => {
  const { nominationId } = await addNomination(db, g.gameId, id(by), id(of));
  await setVotes(db, g.gameId, nominationId, { count: g.seats.length });
  await execute(db, g.gameId, nominationId, { scarletWomanTakesOver: false, survives });
};

const lifeOf = async (seat: StartedGame['seats'][number]) => {
  const v = await phoneView(db, seat);
  return 'life' in v ? v.life : null;
};

beforeEach(async () => {
  db = await createTestDb();
  g = await toDay1(db);
});

describe('winSuggestion', () => {
  it('good wins when the Imp is executed and nobody takes over', async () => {
    g = await toDay1(db, DAY_GAME.map(c => c === 'scarletwoman' ? 'spy' : c));
    await executeOnDay('chef', 'imp');
    expect(await winSuggestion(db, g.gameId)).toEqual({ win: { team: 'good', reason: 'demon_executed' }, mayorHint: false });
  });
  it('shows the required Scarlet Woman takeover on the Storyteller’s execution card', async () => {
    const { nominationId } = await addNomination(db, g.gameId, id('chef'), id('imp'));
    await setVotes(db, g.gameId, nominationId, { count: g.seats.length });
    const view = await stView(db, g.gameId);
    const html = renderToStaticMarkup(createElement(ConfirmProvider, null,
      createElement(DayPanel, { view, act: async () => undefined, offsetMs: 0 }),
    ));
    expect(html).toMatch(/<input[^>]+disabled=""[^>]+checked=""[^>]*\/>The Scarlet Woman/);
  });
  it('continues when a healthy Scarlet Woman takes over on execution without needing a separate ruling', async () => {
    await executeOnDay('chef', 'imp');
    expect(await winSuggestion(db, g.gameId)).toEqual({ win: null, mayorHint: false });
    await openNight(db, g.gameId);
    expect(await openPrompt(db, g.seatOf('scarletwoman'))).toMatchObject({ header: 'You are now the Imp', title: 'Choose a player to kill' });
  });
  it('evil wins when the Saint is executed', async () => {
    await executeOnDay('chef', 'saint');
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'evil', reason: 'saint_executed' });
  });
  it('evil wins with two alive', async () => {
    for (const c of ['washerwoman', 'slayer', 'virgin', 'chef', 'empath', 'mayor', 'soldier', 'saint', 'poisoner']) await markDeath(db, g.gameId, id(c));
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'evil', reason: 'final_two' });
  });
  it('evil wins by execution when the wrong player is voted out with three left', async () => {
    for (const c of ['washerwoman', 'slayer', 'virgin', 'empath', 'mayor', 'soldier', 'saint', 'poisoner']) await markDeath(db, g.gameId, id(c));
    await executeOnDay('scarletwoman', 'chef');
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'evil', reason: 'final_two_by_execution' });
  });
  it('evil wins by the kill when the Imp kills down to two after a death marked at night', async () => {
    for (const c of ['washerwoman', 'slayer', 'virgin', 'mayor', 'soldier', 'saint', 'poisoner']) await markDeath(db, g.gameId, id(c));
    expect(await nightView(db, g.gameId)).toMatchObject({ phase: 'D1', canDusk: true });
    await openNight(db, g.gameId);
    await markDeath(db, g.gameId, id('empath'));
    const imp = g.seatOf('imp');
    const p = (await openPrompt(db, imp))!;
    await submitPrompt(db, imp, { promptId: p.promptId, targetSeatIds: [id('chef')] });
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    await dawn(db, g.gameId);
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'evil', reason: 'final_two_by_kill' });
  });
  it('is nothing while the game goes on', async () => {
    expect(await winSuggestion(db, g.gameId)).toEqual({ win: null, mayorHint: false });
  });
});

describe('Bad Moon Rising win suggestions', () => {
  // Ten players, 7/0/2/1.
  const cast = ['gossip', 'minstrel', 'fool', 'pacifist', 'sailor', 'professor', 'exorcist', 'devilsadvocate', 'mastermind', 'po'];
  const withoutMastermind = cast.map(c => c === 'mastermind' ? 'assassin' : c);
  const mark = (characterId: string) => markDeath(db, g.gameId, id(characterId));
  const current = () => stView(db, g.gameId);
  const suggestion = async () => (await winSuggestion(db, g.gameId)).win;
  const renderEnd = (view: StView) => renderToStaticMarkup(createElement(ConfirmProvider, null,
    createElement(EndGamePanel, { view, act: async () => undefined }),
  ));

  const toDay = async () => {
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
  };
  const startDay = async (characters = cast, scriptId = 'bad-moon-rising') => {
    g = await startedGame(db, characters, { scriptId });
    await openNight(db, g.gameId);
    await toDay();
  };
  const startExtraDay = async () => {
    await executeOnDay('gossip', 'po');
    await openNight(db, g.gameId);
    await toDay();
  };
  const chooseAndConfirm = async (character: string, target: string) => {
    const player = g.seatOf(character);
    const prompt = await openPrompt(db, player);
    if (!prompt) throw new Error(`Expected a prompt for ${character}`);
    await submitPrompt(db, player, { promptId: prompt.promptId, targetSeatIds: [id(target)] });
    const row = (await nightView(db, g.gameId)).rows.find(r => r.kind === 'character' && r.seatId === player.id);
    if (row?.kind !== 'character' || !row.step?.prefill) throw new Error(`Expected a step for ${character}`);
    await confirmStep(db, g.gameId, { seatId: player.id, result: row.step.prefill });
  };

  it('continues through the Demon’s execution and the next night with just two players alive', async () => {
    await startDay();
    for (const c of cast.filter(c => !['gossip', 'mastermind', 'po'].includes(c))) await mark(c);
    await executeOnDay('gossip', 'po');
    expect((await current()).seats.filter(s => s.isAlive)).toHaveLength(2);
    expect(await suggestion()).toBeNull();
    await openNight(db, g.gameId);
    expect(await suggestion()).toBeNull();
  });

  it('suggests evil when the extra day’s executed good player survives', async () => {
    await startDay();
    await startExtraDay();
    await executeOnDay('sailor', 'gossip', true);
    expect((await current()).day?.survivedExecutionSeatId).toBe(id('gossip'));
    expect(await suggestion()).toEqual({ team: 'evil', reason: 'mastermind_good_executed' });
  });

  it('suggests good when the extra day’s executed evil player survives', async () => {
    await startDay();
    await executeOnDay('gossip', 'po');
    await openNight(db, g.gameId);
    await mark('mastermind');
    await chooseAndConfirm('devilsadvocate', 'devilsadvocate');
    await toDay();
    await executeOnDay('gossip', 'devilsadvocate');
    expect((await current()).day?.survivedExecutionSeatId).toBe(id('devilsadvocate'));
    expect(await suggestion()).toEqual({ team: 'good', reason: 'mastermind_evil_executed' });
  });

  it('uses the executed player’s changed alignment', async () => {
    await startDay([...cast, 'goon']);
    await executeOnDay('gossip', 'po');
    await openNight(db, g.gameId);
    await chooseAndConfirm('devilsadvocate', 'goon');
    await toDay();
    expect((await current()).seats.find(s => s.id === id('goon'))?.alignment).toBe('evil');
    await executeOnDay('gossip', 'goon');
    expect(await suggestion()).toEqual({ team: 'good', reason: 'mastermind_evil_executed' });
  });

  describe('a Virgin execution on the extra day', () => {
    const bmr = getScript('bad-moon-rising');
    const script = { ...bmr, id: 'bmr-with-virgin', name: 'Bad Moon Rising with Virgin', characterIds: [...bmr.characterIds, 'virgin'] };
    const renderDay = (view: StView) => renderToStaticMarkup(createElement(ConfirmProvider, null,
      createElement(DayPanel, { view, act: async () => undefined, offsetMs: 0 }),
    ));
    beforeAll(() => registerScriptFile({ script, characters: [] }));
    beforeEach(async () => {
      await db.query('insert into scripts (id, name, is_official, source_json) values ($1, $2, false, $3)', [script.id, script.name, '{}']);
      await startDay(cast.map(c => c === 'exorcist' ? 'virgin' : c), script.id);
      await startExtraDay();
    });

    it('uses the executed nominator until their execution is undone', async () => {
      const { nominationId } = await addNomination(db, g.gameId, id('gossip'), id('virgin'));
      await recordVirgin(db, g.gameId, nominationId, true);
      expect(await suggestion()).toEqual({ team: 'evil', reason: 'mastermind_good_executed' });

      const view = await current();
      expect(renderDay(view)).not.toContain('Change to no effect');
      const death = view.day?.deathsToday.find(d => d.cause === 'virgin_trigger');
      expect(death?.seatId).toBe(id('gossip'));
      await undoDeath(db, g.gameId, death!.deathId);
      expect(await suggestion()).toEqual({ team: 'good', reason: 'mastermind_no_execution' });
    });

    it('counts a late trigger even when the nominator is already dead', async () => {
      const { nominationId: onBlock } = await addNomination(db, g.gameId, id('sailor'), id('mastermind'));
      await setVotes(db, g.gameId, onBlock, { count: g.seats.length });
      const { nominationId } = await addNomination(db, g.gameId, id('gossip'), id('virgin'));
      await mark('gossip');
      await recordVirgin(db, g.gameId, nominationId, true);
      expect(await suggestion()).toEqual({ team: 'evil', reason: 'mastermind_good_executed' });
      expect(renderDay(await current()).includes('Change to no effect')).toBe(true);
      await expect(execute(db, g.gameId, onBlock, { scarletWomanTakesOver: false })).rejects.toMatchObject({
        code: 'INVALID_STATE', message: 'There has already been an execution today',
      });

      await setVotes(db, g.gameId, onBlock, { count: 0 });
      await recordVirgin(db, g.gameId, nominationId, false);
      expect(await suggestion()).toEqual({ team: 'good', reason: 'mastermind_no_execution' });
      expect(await errOf(execute(db, g.gameId, onBlock, { scarletWomanTakesOver: false }))).toMatchObject({
        code: 'INVALID_STATE', message: 'Only the player on the block can be executed',
      });
    });
  });

  it('offers a conditional good win while the extra day has no execution', async () => {
    await startDay();
    await startExtraDay();
    await mark('gossip');
    const view = await current();
    expect(view.end).toEqual({ suggestion: { team: 'good', reason: 'mastermind_no_execution' }, mayorHint: false, result: null });
    expect(renderEnd(view)).toContain('If you end the day with no execution, good wins.');

    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'mastermind_no_execution', notes: null });
    expect((await current()).end.result).toEqual({ team: 'good', reason: 'mastermind_no_execution', notes: null });
  });

  it.each([false, true])('refuses dusk on the extra day with execution recorded = %s', async executed => {
    await startDay();
    await executeOnDay('gossip', 'po');
    expect(await nightView(db, g.gameId)).toMatchObject({ phase: 'D1', canDusk: true });
    await openNight(db, g.gameId);
    await toDay();
    if (executed) await executeOnDay('gossip', 'mastermind');
    expect(await nightView(db, g.gameId)).toMatchObject({ phase: 'D2', canDusk: false });
    await setDayTimer(db, g.gameId, { action: 'start', minutes: 5 });
    const duskState = () => db.query(
      `select g.current_phase, g.day_timer_ends_at, p.ended_at,
              exists (select 1 from phases where game_id = g.id and phase = 'N3') as next_phase,
              exists (select 1 from night_prompts where game_id = g.id and phase = 'N3') as next_prompts
       from games g join phases p on p.game_id = g.id and p.phase = 'D2' where g.id = $1`, [g.gameId]);
    const { rows: before } = await duskState();
    expect(before).toMatchObject([{ current_phase: 'D2', ended_at: null, next_phase: false, next_prompts: false }]);
    await expect(openNight(db, g.gameId)).rejects.toMatchObject({
      code: 'INVALID_STATE', message: 'The game ends today: end it on the end-game panel',
    });
    expect((await duskState()).rows).toEqual(before);
  });

  it('offers Mastermind outcomes based on the script even when the Mastermind was not drawn', async () => {
    await executeOnDay('chef', 'imp');
    const troubleBrewing = renderEnd(await current());

    await startDay(withoutMastermind);
    await executeOnDay('gossip', 'po');
    const badMoonRising = renderEnd(await current());

    for (const label of ['A good player was executed on the extra day', 'An evil player was executed on the extra day', 'No one was executed on the extra day']) {
      expect(badMoonRising).toContain(label);
      expect(troubleBrewing).not.toContain(label);
    }
  });

  it.each([
    ['po', 'godfather'],
    ['godfather', 'po'],
  ])('uses the Godfather’s later kill when confirming %s before %s', async (first, second) => {
    await startDay(['chambermaid', 'gossip', 'tinker', 'godfather', 'po']);
    await markDeath(db, g.gameId, id('tinker'), { abilityOfSeatId: id('tinker') });
    await openNight(db, g.gameId);

    const target = (character: string) => character === 'po' ? 'chambermaid' : 'gossip';
    await chooseAndConfirm(first, target(first));
    await chooseAndConfirm(second, target(second));
    const expected = { team: 'evil', reason: 'final_two' };
    expect(await suggestion()).toEqual(expected);
    await toDay();
    expect(await suggestion()).toEqual(expected);
  });

  it('places the Tinker’s night death after the Po even when it is marked first', async () => {
    await startDay(['chambermaid', 'gossip', 'tinker', 'godfather', 'po']);
    await mark('chambermaid');
    await openNight(db, g.gameId);
    await markDeath(db, g.gameId, id('tinker'), { abilityOfSeatId: id('tinker') });
    await chooseAndConfirm('po', 'gossip');
    expect(await suggestion()).toEqual({ team: 'evil', reason: 'final_two' });
  });

  it('keeps the final-two cause after the Zombuul only seems to die', async () => {
    const characters = withoutMastermind.map(c => c === 'po' ? 'zombuul' : c);
    await startDay(characters);
    for (const c of characters.filter(c => !['gossip', 'sailor', 'zombuul'].includes(c))) await mark(c);
    await executeOnDay('sailor', 'gossip');
    expect(await suggestion()).toEqual({ team: 'evil', reason: 'final_two_by_execution' });

    await openNight(db, g.gameId);
    await mark('zombuul');
    expect(await suggestion()).toEqual({ team: 'evil', reason: 'final_two_by_execution' });
  });

  it('uses the Zombuul’s real execution when both deaths happened in the same phase', async () => {
    await startDay(withoutMastermind.map(c => c === 'po' ? 'zombuul' : c));
    await mark('zombuul');
    expect(await suggestion()).toBeNull();
    await executeOnDay('gossip', 'zombuul');
    expect(await suggestion()).toEqual({ team: 'good', reason: 'demon_executed' });
  });
});

describe('endGame', () => {
  it('records the result and every phone shows it', async () => {
    await executeOnDay('chef', 'imp');
    await endGame(db, g.gameId, { winningTeam: 'good', winReason: 'demon_executed', notes: 'Close one' });
    const { rows: [game] } = await db.query<Record<string, unknown>>(
      'select status, winning_team, win_reason, notes, final_day, final_alive_count, ended_at is not null as ended from games where id = $1', [g.gameId]);
    expect(game).toEqual({ status: 'ended', winning_team: 'good', win_reason: 'demon_executed', notes: 'Close one', final_day: 1, final_alive_count: 10, ended: true });
    const { rows: seats } = await db.query<{ final_character_id: string; final_alignment: string; survived: boolean }>(
      'select final_character_id, final_alignment, survived from seats where id = $1', [id('imp')]);
    expect(seats[0]).toEqual({ final_character_id: 'imp', final_alignment: 'evil', survived: false });
    for (const s of g.seats) expect(await phoneView(db, s)).toEqual({ screen: 'ended', displayName: s.displayName, winningTeam: 'good', nextRoomCode: null });
    expect((await stView(db, g.gameId)).end?.result).toEqual({ team: 'good', reason: 'demon_executed', notes: 'Close one' });
    expect((await errOf(endGame(db, g.gameId, { winningTeam: 'evil', winReason: 'other', notes: null })))?.code).toBe('INVALID_STATE');
  });

  it.each(['final_two_by_kill', 'final_two_by_execution'] as const)('saves the reason %s', async reason => {
    await endGame(db, g.gameId, { winningTeam: 'evil', winReason: reason, notes: null });
    expect((await stView(db, g.gameId)).end.result).toEqual({ team: 'evil', reason, notes: null });
  });
  it('stops everything afterwards (Review Focus 5)', async () => {
    await openNight(db, g.gameId);
    const p = (await openPrompt(db, g.seatOf('chef')))!;
    await endGame(db, g.gameId, { winningTeam: 'evil', winReason: 'other', notes: null });
    expect((await errOf(openNight(db, g.gameId)))?.code).toBe('INVALID_STATE');
    expect((await errOf(dawn(db, g.gameId)))?.code).toBe('INVALID_STATE');
    expect((await errOf(addNomination(db, g.gameId, id('chef'), id('imp'))))?.code).toBe('INVALID_STATE');
    expect((await errOf(sendInfo(db, g.gameId, id('chef'), { draft: { type: 'number', number: 0 } })))?.code).toBe('INVALID_STATE');
    expect((await errOf(submitPrompt(db, g.seatOf('chef'), { promptId: p.promptId, targetSeatIds: [id('imp')] })))?.code).toBe('PROMPT_CLOSED');
  });
});

describe('a phone’s life line (Review Focus 3)', () => {
  it('shows a night death only after dawn, then the ghost vote', async () => {
    await openNight(db, g.gameId);
    const imp = g.seatOf('imp');
    const p = (await openPrompt(db, imp))!;
    await submitPrompt(db, imp, { promptId: p.promptId, targetSeatIds: [id('chef')] });
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    expect(await lifeOf(g.seatOf('chef'))).toEqual({ dead: false, ghostVoteUsed: false });
    await dawn(db, g.gameId);
    await revealNext(db, g.seatOf('chef'));
    expect(await lifeOf(g.seatOf('chef'))).toEqual({ dead: true, ghostVoteUsed: false });
    await setGhostVote(db, g.gameId, id('chef'), true);
    expect(await lifeOf(g.seatOf('chef'))).toEqual({ dead: true, ghostVoteUsed: true });
  });
  it('shows a day death at once', async () => {
    await executeOnDay('chef', 'mayor');
    expect(await lifeOf(g.seatOf('mayor'))).toEqual({ dead: true, ghostVoteUsed: false });
  });
});
