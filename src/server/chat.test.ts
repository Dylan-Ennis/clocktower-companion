import { createTestDb } from '@/server/testDb';
import type { Db } from '@/server/db';
import { DAY_GAME, toDay1 } from '@/server/dayTestKit';
import type { StartedGame } from '@/server/nightTestKit';
import { openNight } from '@/server/night';
import { messagesFor, openConversation, postMessage } from '@/server/chat';
import { endGame } from '@/server/endGame';
import { exportGroup } from '@/server/export';

let db: Db;
let g: StartedGame;
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message?: string }) => e);
const T0 = new Date('2026-12-08T20:00:00Z').getTime();
const at = (ms: number) => new Date(T0 + ms);

beforeEach(async () => {
  db = await createTestDb();
  g = await toDay1(db, DAY_GAME, { playMode: 'online' });
});

const town = (body: string, who = g.seatOf('chef'), ms = 0) =>
  postMessage(db, g.gameId, { seat: who }, { conversationId: null, body }, { now: at(ms) });

describe('the town square', () => {
  it('everyone reads what a player posts, with who said it', async () => {
    await town('I think the Saint is lying');
    const seen = await messagesFor(db, g.gameId, { seat: g.seatOf('imp') });
    expect(seen.messages).toEqual([
      expect.objectContaining({ conversationId: null, senderSeatNumber: 4, fromStoryteller: false, body: 'I think the Saint is lying', kind: 'message' }),
    ]);
  });

  it('the Storyteller can post, and their message says so', async () => {
    await postMessage(db, g.gameId, 'st', { conversationId: null, body: 'Two minutes left' });
    const [m] = (await messagesFor(db, g.gameId, { seat: g.seatOf('chef') })).messages;
    expect(m).toMatchObject({ fromStoryteller: true, senderSeatNumber: null, body: 'Two minutes left' });
  });

  it('players can talk by day only; the Storyteller any time', async () => {
    await openNight(db, g.gameId);
    expect(await errOf(town('psst'))).toMatchObject({ code: 'INVALID_STATE' });
    await postMessage(db, g.gameId, 'st', { conversationId: null, body: 'Night falls' });
    expect((await messagesFor(db, g.gameId, 'st')).messages).toHaveLength(1);
  });

  it('dead players can still talk', async () => {
    await db.query('update seats set is_alive = false where id = $1', [g.seatOf('chef').id]);
    await town('From beyond the grave');
    expect((await messagesFor(db, g.gameId, 'st')).messages).toHaveLength(1);
  });

  it('a message is 1 to 500 characters, trimmed, and kept as plain text', async () => {
    expect(await errOf(town('   '))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await errOf(town('x'.repeat(501)))).toMatchObject({ code: 'BAD_REQUEST' });
    await town('  <b>hi</b>  ');
    expect((await messagesFor(db, g.gameId, 'st')).messages[0].body).toBe('<b>hi</b>');
  });

  it('a player can post at most once a second', async () => {
    await town('one', g.seatOf('chef'), 0);
    expect(await errOf(town('two', g.seatOf('chef'), 400))).toMatchObject({ code: 'BAD_REQUEST' });
    await town('three', g.seatOf('chef'), 1100);
    await town('other player is fine', g.seatOf('imp'), 1150);
  });

  it('returns only messages after the last one a screen has', async () => {
    await town('one', g.seatOf('chef'), 0);
    const first = (await messagesFor(db, g.gameId, 'st')).messages;
    await town('two', g.seatOf('chef'), 2000);
    const next = await messagesFor(db, g.gameId, 'st', first[0].id);
    expect(next.messages.map(m => m.body)).toEqual(['two']);
  });

  it('is only for online games', async () => {
    const db2 = await createTestDb();
    const inPerson = await toDay1(db2);
    expect(await errOf(postMessage(db2, inPerson.gameId, { seat: inPerson.seatOf('chef') }, { conversationId: null, body: 'hi' })))
      .toMatchObject({ code: 'INVALID_STATE' });
  });
});

describe('private chats', () => {
  // DAY_GAME seats: 1 washerwoman, 4 chef, 9 poisoner, 11 imp
  const open = (from: string, ...others: string[]) =>
    openConversation(db, g.gameId, g.seatOf(from), others.map(o => g.seatOf(o).id));
  const say = (from: string, conversationId: string, body: string, ms = 0) =>
    postMessage(db, g.gameId, { seat: g.seatOf(from) }, { conversationId, body }, { now: at(ms) });
  const read = (who: string) => messagesFor(db, g.gameId, { seat: g.seatOf(who) });

  it('only the members read it', async () => {
    const { conversationId } = await open('poisoner', 'imp');
    await say('poisoner', conversationId, 'Bluff the Chef');
    expect((await read('imp')).messages.filter(m => m.conversationId)).toEqual([
      expect.objectContaining({ conversationId, senderSeatNumber: 9, body: 'Bluff the Chef' }),
    ]);
    expect(JSON.stringify(await read('chef'))).not.toContain('Bluff the Chef');
    expect(JSON.stringify(await messagesFor(db, g.gameId, 'st'))).not.toContain('Bluff the Chef');
  });

  it('everyone sees that two players are talking privately, once a day', async () => {
    const { conversationId } = await open('poisoner', 'imp');
    await say('poisoner', conversationId, 'one', 0);
    await say('imp', conversationId, 'two', 2000);
    const notices = (await read('chef')).messages.filter(m => m.kind === 'private_notice');
    expect(notices.map(n => n.body)).toEqual(['P9 and P11 are talking privately.']);
    expect(notices[0]).toMatchObject({ conversationId: null, fromStoryteller: false, senderSeatNumber: null });
  });

  it('has 2 or 3 people, and the same people share one chat', async () => {
    expect(await errOf(open('chef'))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await errOf(open('chef', 'imp', 'poisoner', 'washerwoman'))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await errOf(open('chef', 'chef'))).toMatchObject({ code: 'BAD_REQUEST' });
    const a = await open('chef', 'imp', 'poisoner');
    const b = await open('imp', 'poisoner', 'chef');
    expect(b.conversationId).toBe(a.conversationId);
    expect((await read('poisoner')).conversations).toEqual([{ id: a.conversationId, memberSeatNumbers: [4, 9, 11] }]);
  });

  it('a non-member cannot post in it', async () => {
    const { conversationId } = await open('poisoner', 'imp');
    expect(await errOf(say('chef', conversationId, 'let me in'))).toMatchObject({ code: 'FORBIDDEN' });
    expect(await errOf(postMessage(db, g.gameId, 'st', { conversationId, body: 'hi' }))).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('private messages are in the export once the game has ended, not before', async () => {
    const { conversationId } = await open('poisoner', 'imp');
    await say('poisoner', conversationId, 'Bluff the Chef');
    expect((await exportGroup(db, g.groupId))['chat_messages.csv']).not.toContain('Bluff the Chef');
    await endGame(db, g.gameId, { winningTeam: 'evil', winReason: 'other', notes: '' });
    const files = await exportGroup(db, g.groupId);
    expect(files['chat_messages.csv']).toContain('Bluff the Chef');
    expect(files['conversation_members.csv'].trimEnd().split(/\r\n/)).toHaveLength(1 + 2);
  });
});
