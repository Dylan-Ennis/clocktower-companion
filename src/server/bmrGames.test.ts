import { GET as getPhone } from '@/app/api/games/[gameId]/me/route';
import { GET as getPrompt, POST as submitPrompt } from '@/app/api/games/[gameId]/prompt/route';
import { POST as reveal } from '@/app/api/games/[gameId]/reveal/route';
import { GET as getGrimoire } from '@/app/api/games/[gameId]/st/route';
import { POST as dawn } from '@/app/api/games/[gameId]/st/dawn/route';
import { POST as dusk } from '@/app/api/games/[gameId]/st/dusk/route';
import { POST as end } from '@/app/api/games/[gameId]/st/end/route';
import { POST as execute } from '@/app/api/games/[gameId]/st/execute/route';
import { POST as nominate } from '@/app/api/games/[gameId]/st/nominate/route';
import { POST as confirmStep } from '@/app/api/games/[gameId]/st/step/route';
import { POST as votes } from '@/app/api/games/[gameId]/st/votes/route';
import type { WinSuggestion } from '@/lib/rules/day';
import type { Db } from '@/server/db';
import { cookieNames } from '@/server/http';
import type { PromptView } from '@/server/nightPhone';
import type { NightRowCharacter } from '@/server/nightSt';
import { startedGame } from '@/server/nightTestKit';
import type { PhoneView, RevealCard } from '@/server/phone';
import type { StView } from '@/server/stView';
import { createTestDb } from '@/server/testDb';

type GameRoute = (req: Request, ctx: { params: Promise<{ gameId: string }> }) => Promise<Response>;
const stPosts = { dawn, dusk, end, execute, nominate, step: confirmStep, votes };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function playBmr(characters: string[]) {
  const db = await createTestDb();
  vi.stubGlobal('__ccDb', Promise.resolve(db));
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  const game = await startedGame(db, characters, { scriptId: 'bad-moon-rising' });
  const { gameId, seats, seatOf } = game;
  const stCookie = `${cookieNames.st(gameId)}=${game.stCode}`;
  const seatCookie = (seatId: string) => `${cookieNames.seat(gameId)}=${game.seatTokens.get(seatId)}`;
  const id = (character: string) => seatOf(character).id;

  async function request<T>(path: string, route: GameRoute, cookie: string, body?: object): Promise<T> {
    const method = body === undefined ? 'GET' : 'POST';
    const response = await route(new Request(`http://test/api/games/${gameId}/${path}`, {
      method, headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), { params: Promise.resolve({ gameId }) });
    if (!response.ok) throw new Error(`${method} ${path} returned ${response.status}: ${await response.text()}`);
    return response.json() as Promise<T>;
  }

  const stPost = <T = unknown>(path: keyof typeof stPosts, body = {}) => request<T>(`st/${path}`, stPosts[path], stCookie, body);
  const view = () => request<StView>('st', getGrimoire, stCookie);
  const phone = (seatId: string) => request<PhoneView>('me', getPhone, seatCookie(seatId));
  const night = () => stPost('dusk');
  const day = async () => {
    await stPost('dawn');
    const cards = new Map<string, RevealCard | null>();
    for (const seat of seats) {
      const { card } = await request<{ card: RevealCard | null }>('reveal', reveal, seatCookie(seat.id), {});
      cards.set(seat.id, card);
    }
    return cards;
  };

  return {
    id, seatOf, view, night, day,
    async firstDay() {
      await night();
      await day();
    },
    async choose(character: string, ...targets: string[]) {
      const seatId = id(character);
      const cookie = seatCookie(seatId);
      const { prompt } = await request<{ prompt: PromptView | null }>('prompt', getPrompt, cookie);
      if (!prompt) throw new Error(`No open prompt for ${character}`);
      await request('prompt', submitPrompt, cookie, { promptId: prompt.promptId, targetSeatIds: targets.map(id) });
      const row = (await view()).night?.rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.seatId === seatId);
      if (!row?.step) throw new Error(`No step to confirm for ${character}`);
      await stPost('step', { seatId, result: row.step.prefill });
      return row.step.prefill;
    },
    async execute(by: string, target: string, survives?: boolean) {
      const { nominationId } = await stPost<{ nominationId: string }>('nominate', { nominatorSeatId: id(by), nomineeSeatId: id(target) });
      const count = (await view()).seats.filter(s => s.isAlive && !s.looksDead).length;
      await stPost('votes', { nominationId, count });
      await stPost('execute', { nominationId, scarletWomanTakesOver: false, survives });
    },
    async finish(expected: WinSuggestion, finalDay: number, alive: number) {
      const before = await view();
      expect(before.game).toMatchObject({ scriptId: 'bad-moon-rising', playerCount: seats.length, status: 'in_progress', currentPhase: `D${finalDay}` });
      expect(before.end).toEqual({ suggestion: expected, mayorHint: false, result: null });
      await stPost('end', { winningTeam: expected.team, winReason: expected.reason });
      const after = await view();
      expect(after.game.status).toBe('ended');
      expect(after.end.result).toEqual({ ...expected, notes: null });
      const { rows } = await db.query(
        'select status, winning_team, win_reason, final_day, final_alive_count, ended_at is not null as ended from games where id = $1', [gameId]);
      expect(rows).toEqual([{
        status: 'ended', winning_team: expected.team, win_reason: expected.reason, final_day: finalDay, final_alive_count: alive, ended: true,
      }]);
      for (const seat of seats) expect(await phone(seat.id)).toMatchObject({ screen: 'ended', winningTeam: expected.team });
      await checkGameRows(db, gameId);
    },
  };
}

interface StepRow {
  player_id: string;
  phase: string;
  step_action_id: string | null;
}

async function checkGameRows(db: Db, gameId: string) {
  const { rows: seats } = await db.query<{ player_id: string; is_alive: boolean; survived: boolean }>(
    'select player_id, is_alive, survived from seats where game_id = $1', [gameId]);
  const { rows: deaths } = await db.query<StepRow & { cause: string; source_character_id: string | null }>(
    'select player_id, phase, cause, source_character_id, step_action_id from deaths where game_id = $1', [gameId]);
  const { rows: effects } = await db.query<StepRow & { effect: string; source_character_id: string | null }>(
    'select player_id, phase, effect, source_character_id, step_action_id from status_effects where game_id = $1', [gameId]);

  // A Zombuul appearance belongs to the death of the same player, in the same phase and action.
  const apparentDeaths = effects.filter(e => e.effect === 'appears_dead').map(e => {
    expect(e.source_character_id).toBe('zombuul');
    const matches = deaths.filter(d => d.player_id === e.player_id && d.phase === e.phase && d.step_action_id === e.step_action_id);
    expect(matches).toHaveLength(1);
    return matches[0];
  });
  const deadSeats = seats.filter(s => !s.is_alive).map(s => s.player_id).sort();
  expect(deaths.filter(d => !apparentDeaths.includes(d)).map(d => d.player_id).sort()).toEqual(deadSeats);
  for (const seat of seats) expect(seat.survived).toBe(seat.is_alive);

  const { rows: actions } = await db.query<{ id: string; phase: string; character_id_used: string }>(
    'select id, phase, character_id_used from night_actions where game_id = $1', [gameId]);
  const actionsById = new Map(actions.map(a => [a.id, a]));
  const checkStep = (row: StepRow, what: string, source?: string) => {
    const action = actionsById.get(row.step_action_id ?? '');
    expect(action, `${row.phase} ${what} has a night action in the same game and phase`).toMatchObject({ phase: row.phase });
    if (source) expect(action?.character_id_used).toBe(source);
  };

  for (const death of deaths) {
    if (death.cause !== 'execution' && death.cause !== 'other') expect(death.source_character_id).toBeTruthy();
    // These games use night steps for ability deaths and Demon kills. Day executions are independent.
    if (death.phase.startsWith('N') && death.cause !== 'other') checkStep(death, death.cause, death.source_character_id ?? undefined);
  }
  for (const effect of effects) {
    // Night actions and daytime executions are the only sources of effects in these games.
    if (effect.phase.startsWith('N')) checkStep(effect, effect.effect);
  }
  for (const table of ['role_changes', 'revivals']) {
    const { rows } = await db.query<StepRow>(`select player_id, phase, step_action_id from ${table} where game_id = $1`, [gameId]);
    for (const row of rows) checkStep(row, table);
  }
  const { rows: info } = await db.query<StepRow & { info_type: string; shown_character_id: string | null; released: boolean }>(
    `select player_id, phase, step_action_id, info_type, shown_character_id, released_at is not null as released
     from info_given where game_id = $1`, [gameId]);
  expect(info.filter(row => !row.released)).toEqual([]);
  for (const row of info) {
    // Setup and dawn have their own info rows. The Exorcist's message to the Demon comes from a step.
    if (row.info_type === 'players' && row.shown_character_id === 'exorcist') checkStep(row, 'Exorcist message', 'exorcist');
  }
}

const DEMON_EXECUTED: WinSuggestion = { team: 'good', reason: 'demon_executed' };

describe('complete Bad Moon Rising games', () => {
  it('good wins at 5 when the Pukka is executed after its first kill', async () => {
    const g = await playBmr(['sailor', 'gossip', 'innkeeper', 'assassin', 'pukka']);
    await g.night();
    await g.choose('sailor', 'gossip');
    expect((await g.choose('pukka', 'assassin')).deaths).toEqual([]);
    await g.day();
    await g.night();
    expect((await g.choose('pukka', 'gossip')).deaths).toEqual([{ seatId: g.id('assassin'), cause: 'demon_kill' }]);
    await g.day();
    expect((await g.view()).day?.diedLastNightSeatIds).toEqual([g.id('assassin')]);
    await g.execute('gossip', 'pukka');
    await g.finish(DEMON_EXECUTED, 2, 3);
  });

  it('good wins at 7 when the Shabaloth is exorcised and executed', async () => {
    const g = await playBmr(['chambermaid', 'sailor', 'exorcist', 'courtier', 'fool', 'devilsadvocate', 'shabaloth']);
    await g.firstDay();
    await g.night();
    await g.choose('exorcist', 'shabaloth');
    const cards = await g.day();
    expect(cards.get(g.id('shabaloth'))).toEqual({
      kind: 'info', text: `The Exorcist chose you tonight. They are ${g.seatOf('exorcist').displayName}.`,
    });
    await g.execute('exorcist', 'shabaloth');
    await g.finish(DEMON_EXECUTED, 2, 6);
  });

  it('good wins at 10 when the Po is executed after a three-kill night', async () => {
    const g = await playBmr(['sailor', 'exorcist', 'innkeeper', 'gambler', 'gossip', 'fool', 'pacifist', 'devilsadvocate', 'assassin', 'po']);
    await g.firstDay();
    await g.night();
    expect(await g.choose('po')).toMatchObject({ outcome: 'no_action', deaths: [] });
    await g.day();
    await g.night();
    const killed = ['gossip', 'innkeeper', 'assassin'];
    expect((await g.choose('po', ...killed)).deaths).toEqual(killed.map(c => ({ seatId: g.id(c), cause: 'demon_kill' })));
    await g.day();
    expect((await g.view()).day?.diedLastNightSeatIds.toSorted()).toEqual(killed.map(g.id).toSorted());
    await g.execute('pacifist', 'po');
    await g.finish(DEMON_EXECUTED, 3, 6);
  });

  it('good wins at 7 after two executions of the Zombuul', async () => {
    const g = await playBmr(['sailor', 'innkeeper', 'chambermaid', 'gossip', 'courtier', 'assassin', 'zombuul']);
    await g.firstDay();
    await g.execute('gossip', 'zombuul');
    const first = await g.view();
    expect(first.seats.find(s => s.id === g.id('zombuul'))).toMatchObject({ isAlive: true, looksDead: true });
    expect(first.end.suggestion).toBeNull();
    await g.night();
    await g.day();
    await g.execute('gossip', 'zombuul');
    await g.finish(DEMON_EXECUTED, 2, 6);
  });

  it('good wins at 13 when the now-evil Goon is executed on the Mastermind’s extra day', async () => {
    // The Godfather adds one Outsider.
    const g = await playBmr([
      'sailor', 'chambermaid', 'exorcist', 'innkeeper', 'gambler', 'gossip', 'courtier', 'pacifist',
      'goon', 'mastermind', 'devilsadvocate', 'godfather', 'po',
    ]);
    await g.night();
    await g.choose('devilsadvocate', 'goon');
    await g.day();
    expect((await g.view()).seats.find(s => s.id === g.id('goon'))?.alignment).toBe('evil');
    await g.execute('gossip', 'po');
    expect((await g.view()).end.suggestion).toBeNull();
    await g.night();
    await g.day();
    expect((await g.view()).day?.extraDay).toEqual({ endsOnPhase: 'D2' });
    await g.execute('gossip', 'goon');
    await g.finish({ team: 'good', reason: 'mastermind_evil_executed' }, 2, 11);
  });

  it('good wins at 5 with no execution on the Mastermind’s extra day', async () => {
    const g = await playBmr(['gossip', 'innkeeper', 'chambermaid', 'mastermind', 'shabaloth']);
    await g.firstDay();
    await g.execute('gossip', 'shabaloth');
    expect((await g.view()).end.suggestion).toBeNull();
    await g.night();
    expect((await g.view()).end.suggestion).toBeNull();
    await g.day();
    await g.finish({ team: 'good', reason: 'mastermind_no_execution' }, 2, 4);
  });

  it('evil wins at 5 when the Shabaloth kills twice to leave two', async () => {
    const g = await playBmr(['gossip', 'innkeeper', 'chambermaid', 'devilsadvocate', 'shabaloth']);
    await g.firstDay();
    await g.execute('gossip', 'chambermaid');
    expect((await g.view()).end.suggestion).toBeNull();
    await g.night();
    const killed = ['gossip', 'devilsadvocate'];
    expect((await g.choose('shabaloth', ...killed)).deaths).toEqual(killed.map(c => ({ seatId: g.id(c), cause: 'demon_kill' })));
    await g.day();
    expect((await g.view()).day?.diedLastNightSeatIds.toSorted()).toEqual(killed.map(g.id).toSorted());
    await g.finish({ team: 'evil', reason: 'final_two_by_kill' }, 2, 2);
  });

  it('evil wins at 5 when an execution leaves two', async () => {
    const g = await playBmr(['gossip', 'innkeeper', 'chambermaid', 'devilsadvocate', 'po']);
    await g.firstDay();
    await g.execute('innkeeper', 'devilsadvocate');
    await g.night();
    await g.choose('po', 'chambermaid');
    await g.day();
    expect((await g.view()).end.suggestion).toBeNull();
    await g.execute('innkeeper', 'gossip');
    await g.finish({ team: 'evil', reason: 'final_two_by_execution' }, 2, 2);
  });

  it('evil wins at 10 when the Pacifist saves an executed good player on the Mastermind’s extra day', async () => {
    const g = await playBmr(['gossip', 'chambermaid', 'innkeeper', 'courtier', 'pacifist', 'minstrel', 'gambler', 'devilsadvocate', 'mastermind', 'po']);
    await g.firstDay();
    await g.execute('gossip', 'po');
    expect((await g.view()).end.suggestion).toBeNull();
    await g.night();
    await g.day();
    await g.execute('pacifist', 'gossip', true);
    expect((await g.view()).day?.survivedExecutionSeatId).toBe(g.id('gossip'));
    await g.finish({ team: 'evil', reason: 'mastermind_good_executed' }, 2, 9);
  });
});
