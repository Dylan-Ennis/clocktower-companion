import { getCharacter } from '@/lib/characters';
import type { Db } from '@/server/db';
import { markDeath } from '@/server/day';
import { listSeats, releaseSeat } from '@/server/games';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { nightView, releasePrompt, reopenPrompt, type NightRowCharacter } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { phoneView, revealNext } from '@/server/phone';
import { resendRole } from '@/server/setup';
import { createTestDb } from '@/server/testDb';

// 9 players, 5/2/1/1. P1 to P9 in this order.
const CAST = ['sailor', 'innkeeper', 'fool', 'gossip', 'pacifist', 'goon', 'lunatic', 'mastermind', 'po'];

let db: Db;
let g: StartedGame;
const allowBefore = process.env.ALLOW_UNRELEASED_SCRIPTS;
beforeAll(() => { process.env.ALLOW_UNRELEASED_SCRIPTS = '1'; });
afterAll(() => {
  if (allowBefore === undefined) delete process.env.ALLOW_UNRELEASED_SCRIPTS;
  else process.env.ALLOW_UNRELEASED_SCRIPTS = allowBefore;
});

const id = (c: string) => g.seatOf(c).id;
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message?: string }) => e);
const prompt = (who: string) => openPrompt(db, g.seatOf(who));
const submit = async (who: string, ...targets: string[]) =>
  submitPrompt(db, g.seatOf(who), { promptId: (await prompt(who))!.promptId, targetSeatIds: targets.map(id) });
const screen = async (who: string) => (await phoneView(db, g.seatOf(who))).screen;
const row = async (who: string) =>
  (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.seatId === id(who))!;
const heldRow = async () =>
  (await db.query<{ id: string; released: boolean; header: string | null; waits_for_seat_id: string | null }>(
    `select np.id, np.released_at is not null as released, np.header, np.waits_for_seat_id from night_prompts np
     where np.game_id = $1 and np.seat_id = $2 and np.phase = (select current_phase from games where id = $1)`, [g.gameId, id('po')])).rows[0];
const channel = (who: string) => g.seatOf(who).channelKey;
const nextNight = async () => {
  await dawn(db, g.gameId);
  for (const s of g.seats) await revealNext(db, s);
  await openNight(db, g.gameId);
};
const start = async (shown: string, night: 1 | 2 = 2) => {
  db = await createTestDb();
  g = await startedGame(db, CAST, { scriptId: 'bad-moon-rising', drunkShown: shown });
  await openNight(db, g.gameId);
  if (night === 2) await nextNight();
};

describe('Review Focus 4: the Demon waits for the Lunatic', () => {
  beforeEach(() => start('shabaloth'));

  it('the Demon’s phone shows nothing open until the Lunatic has chosen; then the prompt names the picks', async () => {
    expect(await screen('lunatic')).toBe('prompt_ready');
    expect(await prompt('lunatic')).toMatchObject({ title: getCharacter('shabaloth').promptTitle, count: 2, header: null });
    expect(await prompt('po')).toBeNull();
    const { rows: [st] } = await db.query<{ st_channel_key: string }>('select st_channel_key from games where id = $1', [g.gameId]);
    expect((await submit('lunatic', 'fool', 'goon')).ring.sort()).toEqual([st.st_channel_key, channel('po')].sort());
    expect(await screen('po')).toBe('prompt_ready');
    expect(await prompt('po')).toMatchObject({ title: getCharacter('po').promptTitle, header: 'The Lunatic chose P3, P6' });
    await submit('po', 'fool');
    expect(await screen('po')).toBe('waiting');
  });

  it('the Demon’s phone gets exactly what a player with nothing open gets', async () => {
    await submit('mastermind', 'fool'); // the decoy, answered
    const still = (v: unknown) => JSON.parse(JSON.stringify(v, (k, x) => (['now', 'displayName', 'seatNumber'].includes(k) ? undefined : x)));
    expect(still(await phoneView(db, g.seatOf('po')))).toEqual(still(await phoneView(db, g.seatOf('mastermind'))));
    // Another player choosing does not ring the Demon.
    expect((await submit('sailor', 'fool')).ring).not.toContain(channel('po'));
  });

  it('a hidden prompt cannot be answered, even by its id', async () => {
    const { id: promptId } = await heldRow();
    expect((await errOf(submitPrompt(db, g.seatOf('po'), { promptId, targetSeatIds: [id('fool')] })))?.code).toBe('PROMPT_CLOSED');
    expect((await db.query('select 1 from night_actions')).rows).toEqual([]);
  });

  it('released by hand, then the Lunatic chooses: one release, the open question says whom, the Demon answers once', async () => {
    const r = await releasePrompt(db, g.gameId, id('po'));
    expect(r.ring).toContain(channel('po'));
    const open = (await prompt('po'))!;
    expect(open.header).toBe('The Lunatic has not chosen');
    const before = (await db.query('select released_at::text from night_prompts where seat_id = $1 order by sent_at desc limit 1', [id('po')])).rows;

    expect((await submit('lunatic', 'fool', 'goon')).ring).toContain(channel('po'));
    expect((await db.query('select released_at::text from night_prompts where seat_id = $1 order by sent_at desc limit 1', [id('po')])).rows).toEqual(before);
    expect((await prompt('po'))!).toEqual({ ...open, header: 'The Lunatic chose P3, P6' });
    const answer = () => submitPrompt(db, g.seatOf('po'), { promptId: open.promptId, targetSeatIds: [id('fool')] });
    await answer();
    expect((await errOf(answer()))?.code).toBe('PROMPT_CLOSED');
  });

  it('the Lunatic and the Storyteller at the same moment: one release only', async () => {
    await Promise.all([submit('lunatic', 'fool', 'goon'), releasePrompt(db, g.gameId, id('po'))]);
    const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from events where game_id = $1 and type = 'prompt_released'`, [g.gameId]);
    expect(rows[0].n).toBe(1);
    expect((await heldRow()).header).toBe('The Lunatic chose P3, P6');
  });

  it('a second release does nothing and rings nobody; a prompt that never waited cannot be released', async () => {
    await submit('lunatic', 'fool', 'goon');
    expect(await releasePrompt(db, g.gameId, id('po'))).toEqual({ ring: [] });
    expect((await heldRow()).header).toBe('The Lunatic chose P3, P6');
    expect((await errOf(releasePrompt(db, g.gameId, id('sailor'))))?.code).toBe('INVALID_STATE');
    expect((await errOf(releasePrompt(db, g.gameId, 'nope')))?.code).toBe('NOT_FOUND');
  });

  describe('the Demon knows the choice as it is in the end, and is told once (ruling B28)', () => {
    const atDawn = async () => {
      await dawn(db, g.gameId);
      return revealNext(db, g.seatOf('po'));
    };
    const rechoose = async (...who: string[]) => {
      await reopenPrompt(db, g.gameId, id('lunatic'), 'dusk');
      await submit('lunatic', ...who);
    };

    it('an ordinary night: in its question, and nothing more at dawn', async () => {
      await submit('lunatic', 'fool', 'goon');
      await submit('po', 'fool');
      expect((await row('lunatic')).toldAtDawn).toEqual([]);
      expect(await atDawn()).toMatchObject({ kind: 'nothing' });
    });

    it('tells the Demon at dawn when the matching prompt went unanswered', async () => {
      await submit('lunatic', 'fool', 'goon');
      expect(await prompt('po')).toMatchObject({ header: 'The Lunatic chose P3, P6' });
      const toldAtDawn = (await row('lunatic')).toldAtDawn;
      expect(await atDawn()).toEqual({ kind: 'info', text: 'The Lunatic chose P3, P6 tonight.' });
      expect(toldAtDawn).toEqual([id('po')]);
    });

    it('keeps the prompt open if the Demon answers after its displayed header changed', async () => {
      await releasePrompt(db, g.gameId, id('po'));
      const open = (await prompt('po'))!;
      expect(open.header).toBe('The Lunatic has not chosen');
      await submit('lunatic', 'fool', 'goon');

      const answer = (displayedHeader: string | null) => submitPrompt(db, g.seatOf('po'), {
        promptId: open.promptId, targetSeatIds: [id('fool')], displayedHeader,
      });
      expect((await errOf(answer(open.header)))?.code).toBe('PROMPT_CHANGED');
      const updated = (await prompt('po'))!;
      expect(updated).toMatchObject({ promptId: open.promptId, header: 'The Lunatic chose P3, P6' });
      await answer(updated.header);
      expect(await atDawn()).toMatchObject({ kind: 'nothing' });
    });

    it('answered before the Lunatic chose: at dawn, though the Lunatic’s step is not confirmed', async () => {
      await releasePrompt(db, g.gameId, id('po'));
      await submit('po', 'fool');
      await submit('lunatic', 'fool', 'goon');
      expect((await heldRow()).header).toBe('The Lunatic has not chosen');
      expect((await row('lunatic')).toldAtDawn).toEqual([id('po')]);
      expect(await atDawn()).toEqual({ kind: 'info', text: 'The Lunatic chose P3, P6 tonight.' });
    });

    it('a changed choice goes into a question still open', async () => {
      await submit('lunatic', 'fool', 'goon');
      expect((await reopenPrompt(db, g.gameId, id('lunatic'), 'dusk')).ring).toContain(channel('po'));
      expect(await prompt('po')).toMatchObject({ header: 'The Lunatic has not chosen' });
      expect((await submit('lunatic', 'sailor', 'goon')).ring).toContain(channel('po'));
      expect(await prompt('po')).toMatchObject({ header: 'The Lunatic chose P1, P6' });
      await submit('po', 'fool');
      expect(await atDawn()).toMatchObject({ kind: 'nothing' });
    });

    it('a choice changed after the Demon answered: at dawn, as a new choice', async () => {
      await submit('lunatic', 'fool', 'goon');
      await submit('po', 'fool');
      await rechoose('sailor', 'goon');
      expect((await heldRow()).header).toBe('The Lunatic chose P3, P6');
      expect(await atDawn()).toEqual({ kind: 'info', text: 'The Lunatic chose again tonight: P1, P6. This replaces the choice you saw before.' });
    });

    it('changed and changed back is nothing new; a Demon who answers again reads the new one in its question', async () => {
      await submit('lunatic', 'fool', 'goon');
      await submit('po', 'fool');
      await rechoose('sailor', 'goon');
      await reopenPrompt(db, g.gameId, id('po'), 'dusk');
      expect(await prompt('po')).toMatchObject({ header: 'The Lunatic chose P1, P6' });
      await submit('po', 'fool');
      await rechoose('fool', 'goon');
      await rechoose('sailor', 'goon');
      expect(await atDawn()).toMatchObject({ kind: 'nothing' });
    });

    it('reopening the Lunatic does not release a hidden question', async () => {
      await db.query(`update night_prompts set submitted_at = now() where game_id = $1 and seat_id = $2 and submitted_at is null`, [g.gameId, id('lunatic')]);
      await reopenPrompt(db, g.gameId, id('lunatic'), 'dusk');
      expect(await prompt('po')).toBeNull();
    });
  });

  describe('dawn waits only for a prompt that is still hidden (ruling B20)', () => {
    const HIDDEN = { canDawn: false };
    const FREE = { canDawn: true, held: [] };

    it('refused until it is released; after that the Demon is only one of those still choosing', async () => {
      const view = await nightView(db, g.gameId);
      expect(view).toMatchObject(HIDDEN);
      expect(view.held).toEqual([{ seatId: id('po'), waitsForSeatId: id('lunatic') }]);
      expect(await errOf(dawn(db, g.gameId))).toMatchObject({ code: 'INVALID_STATE', message: expect.stringContaining('Release') });
      await releasePrompt(db, g.gameId, id('po'));
      const after = await nightView(db, g.gameId);
      expect(after).toMatchObject(FREE);
      expect(after.progress.waitingOnSeatIds).toContain(id('po'));
      await dawn(db, g.gameId);
    });

    it('works with the Demon’s seat freed after the release', async () => {
      await submit('lunatic', 'fool', 'goon');
      await releaseSeat(db, g.gameId, id('po'));
      expect((await listSeats(db, g.gameId)).find(s => s.id === id('po'))!.releasedAt).not.toBeNull();
      expect(await nightView(db, g.gameId)).toMatchObject(FREE);
      await dawn(db, g.gameId);
    });

    it('works when the Demon’s answer was reopened', async () => {
      await submit('lunatic', 'fool', 'goon');
      await submit('po');
      await reopenPrompt(db, g.gameId, id('po'), 'dusk');
      expect(await screen('po')).toBe('prompt_ready');
      expect(await nightView(db, g.gameId)).toMatchObject(FREE);
      await dawn(db, g.gameId);
    });
  });

  it('every prompt that waits for the Lunatic is released together, by hand or by their choice', async () => {
    // No script has two Demons at dusk, so a second waiting prompt is made by hand.
    const second = () => db.query(
      `update night_prompts set waits_for_seat_id = $3 where game_id = $1 and seat_id = $2 and phase = (select current_phase from games where id = $1)`,
      [g.gameId, id('mastermind'), id('lunatic')]);
    await second();
    expect(await prompt('mastermind')).toBeNull();
    const r = await releasePrompt(db, g.gameId, id('po'));
    expect(r.ring).toEqual(expect.arrayContaining([channel('po'), channel('mastermind')]));
    for (const who of ['po', 'mastermind']) expect(await prompt(who)).toMatchObject({ header: 'The Lunatic has not chosen' });
    expect(await releasePrompt(db, g.gameId, id('mastermind'))).toEqual({ ring: [] });

    await nextNight();
    await second();
    expect((await submit('lunatic', 'fool', 'goon')).ring).toEqual(expect.arrayContaining([channel('po'), channel('mastermind')]));
    for (const who of ['po', 'mastermind']) expect(await prompt(who)).toMatchObject({ header: 'The Lunatic chose P3, P6' });
  });

  it('a dead Lunatic keeps nobody waiting', async () => {
    await releasePrompt(db, g.gameId, id('po'));
    await submit('po', 'fool');
    await dawn(db, g.gameId);
    await markDeath(db, g.gameId, id('lunatic'));
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId);
    expect(await heldRow()).toMatchObject({ waits_for_seat_id: null, header: null });
    expect(await screen('po')).toBe('prompt_ready');
    expect(await nightView(db, g.gameId)).toMatchObject({ canDawn: true, held: [] });
  });
});

describe('only on nights the shown Demon would choose', () => {
  it('a shown Po does nothing on night 1, "nobody" is named as such, and three picks follow it', async () => {
    db = await createTestDb();
    const cast = CAST.map(c => (c === 'po' ? 'pukka' : c));
    g = await startedGame(db, cast, { scriptId: 'bad-moon-rising', drunkShown: 'po' });
    await openNight(db, g.gameId);
    expect(await prompt('lunatic')).toMatchObject({ title: 'Pick the player you suspect most' });
    expect(await prompt('pukka')).toMatchObject({ title: getCharacter('pukka').promptTitle, header: null });
    await nextNight();
    expect(await prompt('pukka')).toBeNull();
    await submit('lunatic');
    expect(await prompt('pukka')).toMatchObject({ header: 'The Lunatic chose nobody' });
    await submit('pukka', 'fool');
    await nextNight();
    expect(await prompt('lunatic')).toMatchObject({ count: 3 });
  });

  it('a shown Pukka chooses on night 1, but the Demon is asked nothing then: its decoy does not wait (ruling B20)', async () => {
    await start('pukka', 1);
    expect(await prompt('lunatic')).toMatchObject({ title: getCharacter('pukka').promptTitle });
    expect(await nightView(db, g.gameId)).toMatchObject({ canDawn: true, held: [] });
    expect((await submit('lunatic', 'fool')).ring).not.toContain(channel('po'));
    expect(await prompt('po')).toMatchObject({ title: 'Pick the player you suspect most', header: null });
    await dawn(db, g.gameId);
  });
});

describe('the Lunatic never learns what they are', () => {
  it('their role card, a reminder, their prompts and their screens name the shown Demon or nothing', async () => {
    db = await createTestDb();
    g = await startedGame(db, CAST, { scriptId: 'bad-moon-rising', drunkShown: 'pukka', revealRoles: false });
    const seen: unknown[] = [];
    const look = async () => {
      seen.push(await phoneView(db, g.seatOf('lunatic')), await openPrompt(db, g.seatOf('lunatic')));
      for (;;) {
        const card = await revealNext(db, g.seatOf('lunatic'));
        if (!card) break;
        seen.push(card);
      }
    };
    await look();
    expect(seen.at(-1)).toMatchObject({ kind: 'role', characterName: 'Pukka', team: 'demon', abilityText: getCharacter('pukka').abilityText });
    await resendRole(db, g.gameId, id('lunatic'));
    await look();
    expect(seen.at(-1)).toMatchObject({ kind: 'role_reminder', characterName: 'Pukka' });
    await openNight(db, g.gameId);
    await look();
    await submit('lunatic', 'fool');
    await look();
    await submit('po', 'fool');
    await dawn(db, g.gameId);
    await look();
    expect(JSON.stringify(seen)).not.toMatch(/lunatic/i);
  });

  it('the Storyteller’s row names the real character, and who they think they are', async () => {
    await start('shabaloth');
    await submit('lunatic', 'fool', 'goon');
    expect(await row('lunatic')).toMatchObject({ characterId: 'lunatic', actingAs: 'shabaloth', isDrunk: true, worked: false, submission: { targetSeatIds: [id('fool'), id('goon')] } });
  });
});
