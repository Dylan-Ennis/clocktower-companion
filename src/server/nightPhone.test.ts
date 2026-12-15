import { createTestDb } from '@/server/testDb';
import { charactersForScript } from '@/lib/characters';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, nightView, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { phoneView, revealNext } from '@/server/phone';
import { confirmStep } from '@/server/steps';
import { releaseSeat, seatFromToken } from '@/server/games';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
const EIGHT = ['empath', 'fortuneteller', 'washerwoman', 'chef', 'soldier', 'drunk', 'poisoner', 'imp'];

beforeEach(async () => {
  db = await createTestDb();
  g = await startedGame(db, EIGHT);
});

const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);
const promptOf = async (id: string) => (await openPrompt(db, g.seatOf(id)))!;
const submit = async (id: string, ...targets: string[]) =>
  submitPrompt(db, g.seatOf(id), { promptId: (await promptOf(id)).promptId, targetSeatIds: targets.map(t => g.seatOf(t).id) });

describe('phoneView with night prompts', () => {
  it('waits until Dusk, then offers the prompt behind the shared card', async () => {
    expect((await phoneView(db, g.seatOf('empath'))).screen).toBe('waiting');
    expect(await openPrompt(db, g.seatOf('empath'))).toBeNull();
    await openNight(db, g.gameId);
    expect(await phoneView(db, g.seatOf('empath'))).toMatchObject({ screen: 'prompt_ready', displayName: 'P1', life: { dead: false, ghostVoteUsed: false }, phase: 'N1' });
  });

  it('shows an unseen role card before the prompt', async () => {
    const fresh = await startedGame(db, EIGHT, { revealRoles: false });
    await openNight(db, fresh.gameId);
    expect((await phoneView(db, fresh.seats[0])).screen).toBe('reveal_ready');
  });
});

describe('openPrompt', () => {
  beforeEach(() => openNight(db, g.gameId));

  it('gives real forms and the decoy the same shape', async () => {
    expect(await promptOf('poisoner')).toMatchObject({ title: 'Choose a player to poison', header: null, count: 1, allowSelf: true });
    expect(await promptOf('fortuneteller')).toMatchObject({ title: 'Choose two players', count: 2, allowSelf: true });
    expect(await promptOf('empath')).toMatchObject({ title: 'Pick the player you suspect most', count: 1, allowSelf: false });
    const p = await promptOf('empath');
    expect(p.players).toHaveLength(8);
    expect(p.players[0]).toEqual({ seatId: g.seats[0].id, displayName: 'P1', seatNumber: 1, alive: true, isYou: true });
    expect(p.players.filter(x => x.isYou)).toHaveLength(1);
  });

  it('never carries a character beyond the prompt’s own words', async () => {
    for (const s of g.seats) {
      const p = (await openPrompt(db, s))!;
      const text = JSON.stringify({ ...p, title: '', header: '' }).toLowerCase();
      for (const c of charactersForScript('trouble-brewing')) {
        expect(text).not.toContain(`"${c.id}"`);
        expect(text).not.toContain(c.name.toLowerCase());
      }
    }
  });
});

describe('submitPrompt', () => {
  beforeEach(() => openNight(db, g.gameId));

  it('records a real choice as a night action and rings only the Storyteller', async () => {
    const r = await submit('poisoner', 'empath');
    const { rows: [st] } = await db.query<{ st_channel_key: string }>('select st_channel_key from games where id = $1', [g.gameId]);
    expect(r).toEqual({ ring: [st.st_channel_key] });
    const { rows } = await db.query('select phase, player_id, character_id_used, target_1_id, target_2_id from night_actions');
    expect(rows).toEqual([{ phase: 'N1', player_id: g.seatOf('poisoner').playerId, character_id_used: 'poisoner', target_1_id: g.seatOf('empath').playerId, target_2_id: null }]);
    expect((await phoneView(db, g.seatOf('poisoner'))).screen).toBe('waiting');
  });

  it('records the Drunk’s choice under the character they think they are', async () => {
    await dawn(db, g.gameId);
    await openNight(db, g.gameId);
    await submit('drunk', 'empath');
    const { rows } = await db.query<{ character_id_used: string }>('select character_id_used from night_actions');
    expect(rows).toEqual([{ character_id_used: 'monk' }]);
  });

  it('records two players for the Fortune Teller, and a decoy as a suspicion pick', async () => {
    await submit('fortuneteller', 'imp', 'fortuneteller');
    await submit('empath', 'imp');
    const { rows: [ft] } = await db.query<{ target_1_id: string; target_2_id: string }>('select target_1_id, target_2_id from night_actions');
    expect([ft.target_1_id, ft.target_2_id]).toEqual([g.seatOf('imp').playerId, g.seatOf('fortuneteller').playerId]);
    const { rows } = await db.query('select phase, player_id, suspected_player_id from suspicion_picks');
    expect(rows).toEqual([{ phase: 'N1', player_id: g.seatOf('empath').playerId, suspected_player_id: g.seatOf('imp').playerId }]);
  });

  describe('refuses submissions that should not count (Review Focus 2)', () => {
    it('a second submission', async () => {
      const promptId = (await promptOf('empath')).promptId;
      await submitPrompt(db, g.seatOf('empath'), { promptId, targetSeatIds: [g.seatOf('imp').id] });
      expect((await errOf(submitPrompt(db, g.seatOf('empath'), { promptId, targetSeatIds: [g.seatOf('chef').id] })))?.code).toBe('PROMPT_CLOSED');
      expect((await db.query('select 1 from suspicion_picks')).rows).toHaveLength(1);
    });

    it('two submissions racing', async () => {
      const promptId = (await promptOf('empath')).promptId;
      const tries = await Promise.all([g.seatOf('imp').id, g.seatOf('chef').id].map(t =>
        submitPrompt(db, g.seatOf('empath'), { promptId, targetSeatIds: [t] }).then(() => 'ok', e => e.code)));
      expect(tries.sort()).toEqual(['PROMPT_CLOSED', 'ok']);
      expect((await db.query('select 1 from suspicion_picks')).rows).toHaveLength(1);
    });

    it('another seat’s prompt', async () => {
      const promptId = (await promptOf('poisoner')).promptId;
      expect((await errOf(submitPrompt(db, g.seatOf('empath'), { promptId, targetSeatIds: [g.seatOf('imp').id] })))?.code).toBe('PROMPT_CLOSED');
    });

    it('after Dawn', async () => {
      const promptId = (await promptOf('empath')).promptId;
      await dawn(db, g.gameId);
      expect((await errOf(submitPrompt(db, g.seatOf('empath'), { promptId, targetSeatIds: [g.seatOf('imp').id] })))?.code).toBe('PROMPT_CLOSED');
      expect((await phoneView(db, g.seatOf('empath'))).screen).toBe('reveal_ready'); // the dawn card, not the prompt
    });

    it('a released seat’s old token no longer finds the seat', async () => {
      const empath = g.seatOf('empath');
      const { rows: [{ seat_token_hash: before }] } = await db.query<{ seat_token_hash: string }>('select seat_token_hash from seats where id = $1', [empath.id]);
      await releaseSeat(db, g.gameId, empath.id);
      const { rows: [{ seat_token_hash: after }] } = await db.query<{ seat_token_hash: string }>('select seat_token_hash from seats where id = $1', [empath.id]);
      expect(after).not.toBe(before);
      expect(await seatFromToken(db, g.gameId, 'any-old-token')).toBeNull();
    });
  });

  describe('refuses bad targets and leaves the prompt open (Review Focus 3)', () => {
    const cases: [string, string, (seat: (id: string) => string) => string[]][] = [
      ['no players', 'poisoner', () => []],
      ['two players for one', 'poisoner', s => [s('empath'), s('chef')]],
      ['the same player twice', 'fortuneteller', s => [s('imp'), s('imp')]],
      ['themself on the decoy', 'empath', s => [s('empath')]],
      ['garbage', 'empath', () => ['nope']],
    ];
    for (const [name, who, targets] of cases) {
      it(name, async () => {
        const promptId = (await promptOf(who)).promptId;
        const e = await errOf(submitPrompt(db, g.seatOf(who), { promptId, targetSeatIds: targets(id => g.seatOf(id).id) }));
        expect(e?.code).toBe('INVALID_TARGETS');
        expect((await phoneView(db, g.seatOf(who))).screen).toBe('prompt_ready');
      });
    }

    it('a seat from another game', async () => {
      const other = await startedGame(db, EIGHT);
      const promptId = (await promptOf('empath')).promptId;
      const e = await errOf(submitPrompt(db, g.seatOf('empath'), { promptId, targetSeatIds: [other.seats[0].id] }));
      expect(e?.code).toBe('INVALID_TARGETS');
    });
  });
});

describe('a kill confirmed mid-night stays hidden until dawn (Review Focus 1)', () => {
  it('other phones still list the victim as alive', async () => {
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    await openNight(db, g.gameId);
    const victim = g.seatOf('chef');
    const before = await phoneView(db, victim);
    // The real path: the Imp chooses, the Storyteller confirms.
    await submit('imp', 'chef');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: victim.id, newImpSeatId: null });
    const { rows } = await db.query<{ is_alive: boolean }>('select is_alive from seats where id = $1', [victim.id]);
    expect(rows[0].is_alive).toBe(false);
    const p = await promptOf('empath');
    expect(p.players.find(x => x.seatId === victim.id)?.alive).toBe(true);
    // Everything the victim's phone is sent is unchanged, the table included (bar the clock).
    const still = (v: unknown) => JSON.parse(JSON.stringify(v, (key, value) => (key === 'now' ? undefined : value)));
    expect(still(await phoneView(db, victim))).toEqual(still(before));
  });
});

describe('the prompts of Bad Moon Rising', () => {
  // 10 players, 7/0/2/1.
  const CAST = ['gambler', 'courtier', 'professor', 'exorcist', 'chambermaid', 'sailor', 'fool', 'devilsadvocate', 'assassin', 'po'];
  const allowBefore = process.env.ALLOW_UNRELEASED_SCRIPTS;
  beforeAll(() => { process.env.ALLOW_UNRELEASED_SCRIPTS = '1'; });
  afterAll(() => {
    if (allowBefore === undefined) delete process.env.ALLOW_UNRELEASED_SCRIPTS;
    else process.env.ALLOW_UNRELEASED_SCRIPTS = allowBefore;
  });
  const id = (c: string) => g.seatOf(c).id;
  const choose = async (who: string, targets: string[], characterId?: string) =>
    submitPrompt(db, g.seatOf(who), { promptId: (await promptOf(who)).promptId, targetSeatIds: targets.map(id), ...(characterId === undefined ? {} : { characterId }) });
  const refused = async (who: string, targets: string[], characterId?: string) => {
    expect((await errOf(choose(who, targets, characterId)))?.code).toBe('INVALID_TARGETS');
    expect((await phoneView(db, g.seatOf(who))).screen).toBe('prompt_ready');
  };
  /** Ends the night and begins the next one. */
  const nextNight = async () => {
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
  };
  const dead = (c: string) => db.query('update seats set is_alive = false where id = $1', [id(c)]);
  const actionOf = async (who: string) =>
    (await db.query(
      `select character_id_used, target_1_id, target_2_id, target_3_id, target_character_id from night_actions
       where game_id = $1 and player_id = $2 order by submitted_at desc limit 1`, [g.gameId, g.seatOf(who).playerId])).rows[0];

  beforeEach(async () => {
    g = await startedGame(db, CAST, { scriptId: 'bad-moon-rising' });
    await openNight(db, g.gameId);
    await nextNight();
  });

  it('"nobody" is an answer on an optional prompt only, and is kept as a choice of nobody', async () => {
    await refused('gambler', []);
    await refused('sailor', []);
    await refused('fool', []); // the decoy
    for (const who of ['courtier', 'assassin', 'po']) {
      expect(await promptOf(who)).toMatchObject({ optional: true });
      await choose(who, []);
      expect(await actionOf(who)).toEqual({ character_id_used: who, target_1_id: null, target_2_id: null, target_3_id: null, target_character_id: null });
      expect((await phoneView(db, g.seatOf(who))).screen).toBe('waiting');
    }
  });

  it('a player and a character: both are needed, the character from this script', async () => {
    await refused('gambler', ['po']);
    await refused('gambler', [], 'po');
    await refused('gambler', ['po'], 'imp');
    await refused('gambler', ['po'], 'nope');
    await refused('gambler', ['po'], '');
    await choose('gambler', ['po'], 'shabaloth');
    expect(await actionOf('gambler')).toMatchObject({ target_1_id: g.seatOf('po').playerId, target_character_id: 'shabaloth' });
  });

  it('a character alone: no player may come with it', async () => {
    expect(await promptOf('courtier')).toMatchObject({ count: 0, chooseCharacter: true, optional: true });
    await refused('courtier', ['po'], 'po');
    await choose('courtier', [], 'po');
    expect(await actionOf('courtier')).toMatchObject({ target_1_id: null, target_character_id: 'po' });
  });

  it('a character is refused when the prompt asks for none', async () => {
    await refused('sailor', ['fool'], 'po');
    await refused('assassin', [], 'po');
  });

  it('lists the whole script, in the same order for everyone, only where a character is asked for', async () => {
    const script = charactersForScript('bad-moon-rising').map(c => ({ id: c.id, name: c.name }));
    expect((await promptOf('gambler')).characters).toEqual(script);
    expect((await promptOf('courtier')).characters).toEqual(script);
    for (const who of ['sailor', 'fool', 'po']) expect(await promptOf(who)).not.toHaveProperty('characters');
  });

  it('only the living, or only the dead, where the prompt says so (as they were at dusk)', async () => {
    await dead('fool');
    await nextNight();
    expect(await promptOf('sailor')).toMatchObject({ targets: 'alive' });
    await refused('sailor', ['fool']);
    await choose('sailor', ['po']);
    await refused('chambermaid', ['po', 'fool']);
    await refused('professor', ['po']);
    await dead('po'); // during the night: no phone knows yet
    await choose('chambermaid', ['po', 'sailor']);
    await choose('professor', ['fool']);
    await choose('gambler', ['fool'], 'fool'); // the dead may be guessed
  });

  it('the decoy looks the same as in any other script', async () => {
    const tb = await startedGame(db, EIGHT);
    await openNight(db, tb.gameId);
    const look = (p: object) => ({ ...p, promptId: '', players: [] });
    expect(look(await promptOf('fool'))).toEqual(look((await openPrompt(db, tb.seatOf('empath')))!));
  });

  it('the Professor gets the decoy while nobody is dead', async () => {
    expect(await promptOf('professor')).toMatchObject({ title: 'Pick the player you suspect most' });
  });

  it('the Po chose nobody, so next night it takes exactly three', async () => {
    await choose('po', []);
    await setPoisonOverride(db, g.gameId, id('po'), true); // poisoned or not (ruling B3)
    await nextNight();
    expect(await promptOf('po')).toMatchObject({ count: 3, optional: false });
    await refused('po', []);
    await refused('po', ['fool', 'sailor']);
    await refused('po', ['fool', 'sailor', 'sailor']);
    await choose('po', ['fool', 'sailor', 'gambler']);
    expect(await actionOf('po')).toMatchObject({
      target_1_id: g.seatOf('fool').playerId, target_2_id: g.seatOf('sailor').playerId, target_3_id: g.seatOf('gambler').playerId,
    });
    const row = (await nightView(db, g.gameId)).rows.find(r => r.kind === 'character' && r.actingAs === 'po');
    expect(row).toMatchObject({ submission: { targetSeatIds: [id('fool'), id('sailor'), id('gambler')] } });
    await nextNight();
    expect(await promptOf('po')).toMatchObject({ count: 1, optional: true });
  });

  it('a Po that did not answer did not choose nobody', async () => {
    await nextNight();
    expect(await promptOf('po')).toMatchObject({ count: 1 });
  });

  it('an unanswered night does not lose the three the Po had earned (ruling B22)', async () => {
    await choose('po', []);
    await nextNight();
    expect(await promptOf('po')).toMatchObject({ count: 3 });
    await nextNight();
    expect(await promptOf('po')).toMatchObject({ count: 3, optional: false });
    await nextNight();
    await choose('po', ['fool', 'sailor', 'gambler']);
    await nextNight();
    expect(await promptOf('po')).toMatchObject({ count: 1 });
  });

  it('an exorcised night changes nothing for the Po (ruling B3)', async () => {
    const exorcise = async () => {
      await choose('exorcist', ['po']);
      await confirmStep(db, g.gameId, { seatId: id('exorcist'), result: await suggested('exorcist') });
    };
    const suggested = async (who: string) =>
      (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === who)!.step!.prefill;
    // Choosing nobody while exorcised earns nothing.
    await exorcise();
    await choose('po', []);
    await nextNight();
    expect(await promptOf('po')).toMatchObject({ count: 1 });
    // What was earned before stays, whatever was chosen while exorcised.
    await choose('po', []);
    await nextNight();
    expect(await promptOf('po')).toMatchObject({ count: 3 });
    await exorcise();
    await choose('po', ['fool', 'sailor', 'gambler']);
    await nextNight();
    expect(await promptOf('po')).toMatchObject({ count: 3 });
  });

  it('the Exorcist and the Devil’s Advocate cannot choose the same player two nights running', async () => {
    await choose('exorcist', ['fool']);
    await choose('devilsadvocate', ['po']);
    await nextNight();
    expect(await promptOf('exorcist')).toMatchObject({ notSeatIds: [id('fool')] });
    await refused('exorcist', ['fool']);
    await refused('devilsadvocate', ['po']);
    await choose('exorcist', ['sailor']);
    await nextNight();
    await choose('exorcist', ['fool']);
    await choose('devilsadvocate', ['po']); // no choice last night
  });
});
