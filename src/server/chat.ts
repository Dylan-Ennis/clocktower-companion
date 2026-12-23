import { TRAVELLER_ID } from '@/lib/characters';
import type { Db } from '@/server/db';
import { AppError } from '@/server/errors';
import type { SeatRow } from '@/server/games';
import { lockNightGame, type Rings } from '@/server/night';
import { isUuid } from '@/server/sql';
import { daySeats } from '@/server/day';
import { activeTraveller } from '@/server/travellerAbilityState';

/**
 * Online games: the town square (everyone) and private chats (2 or 3 players). Messages are plain
 * text. They reach phones only through the server, which decides who may read what: a private
 * chat's words go to its members and nobody else until the game has ended.
 */

export type Viewer = { seat: SeatRow } | 'st';

export interface ChatMessage {
  id: string;
  /** Null: the town square. */
  conversationId: string | null;
  /** The sender's seat; null for the Storyteller. */
  senderSeatNumber: number | null;
  fromStoryteller: boolean;
  kind: 'message' | 'private_notice';
  body: string;
  sentAt: string;
  phase: string | null;
}

export const MAX_MESSAGE = 500;
const MIN_GAP_MS = 1000;
type Clock = { now?: Date };

async function requirePresentTraveller(tx: Db, seat: SeatRow): Promise<void> {
  if (seat.currentCharacterId !== TRAVELLER_ID) return;
  const { rows: [present] } = await tx.query('select 1 from seats where id = $1 and traveller_departed_at is null', [seat.id]);
  if (!present) throw new AppError('FORBIDDEN', 'This Traveller has left the game');
}

async function requireMatronNeighbors(tx: Db, gameId: string, phase: string | null, players: string[]): Promise<void> {
  if (!phase?.startsWith('D')) return;
  const { rows } = await tx.query(
    "select 1 from seats where game_id = $1 and traveller_type = 'matron' and is_alive and traveller_departed_at is null", [gameId]);
  if (!rows.length) return;
  const seats = await daySeats(tx, gameId, Number(phase.slice(1)));
  if (!activeTraveller(seats, 'matron')) return;
  const circle = seats.filter(s => !s.departedAt).map(s => s.playerId);
  const first = circle.indexOf(players[0]);
  const next = circle.indexOf(players[1]);
  if (players.length !== 2 || first < 0 || next < 0 || ![1, circle.length - 1].includes(Math.abs(first - next))) {
    throw new AppError('INVALID_STATE', 'The Matron allows private chats only between neighbors');
  }
}

/** Posts a message to the town square (conversationId null) or a private chat. */
export async function postMessage(
  db: Db, gameId: string, sender: Viewer, input: { conversationId: string | null; body: string }, clock: Clock = {},
): Promise<Rings> {
  const now = clock.now ?? new Date();
  const body = input.body.trim();
  if (body.length < 1 || body.length > MAX_MESSAGE) throw new AppError('BAD_REQUEST', `A message is 1 to ${MAX_MESSAGE} characters`);
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.play_mode !== 'online') throw new AppError('INVALID_STATE', 'Chat is for online games');
    if (game.status !== 'in_progress') throw new AppError('INVALID_STATE', 'The chat opens when the game starts');
    const isDay = !!game.current_phase?.startsWith('D');
    if (sender !== 'st') {
      if (sender.seat.gameId !== gameId) throw new AppError('FORBIDDEN', 'Not in this game');
      await requirePresentTraveller(tx, sender.seat);
      if (!isDay) throw new AppError('INVALID_STATE', 'The town sleeps: chat opens at dawn');
      const { rows: [last] } = await tx.query<{ created_at: Date | string }>(
        `select created_at from chat_messages where game_id = $1 and sender_player_id = $2 order by created_at desc limit 1`,
        [gameId, sender.seat.playerId]);
      if (last && now.getTime() - new Date(last.created_at).getTime() < MIN_GAP_MS) throw new AppError('BAD_REQUEST', 'Slow down: one message a second');
    }
    if (input.conversationId !== null) {
      const members = isUuid(input.conversationId) ? await membersOf(tx, gameId, input.conversationId) : [];
      if (sender === 'st' || !members.some(m => m.playerId === sender.seat.playerId)) {
        throw new AppError('FORBIDDEN', 'Only its members can write in a private chat');
      }
      await requireMatronNeighbors(tx, gameId, game.current_phase, members.map(m => m.playerId));
      // The first private word of the day is seen by the whole town, but not what was said.
      const { rows: today } = await tx.query(
        'select 1 from chat_messages where conversation_id = $1 and phase = $2 limit 1', [input.conversationId, game.current_phase]);
      if (today.length === 0) {
        await tx.query(
          `insert into chat_messages (game_id, phase, kind, body, created_at) values ($1, $2, 'private_notice', $3, $4)`,
          [gameId, game.current_phase, `${listNames(members.map(m => m.name))} are talking privately.`, now]);
      }
    }
    await tx.query(
      `insert into chat_messages (game_id, phase, sender_player_id, conversation_id, kind, body, created_at)
       values ($1, $2, $3, $4, 'message', $5, $6)`,
      [gameId, game.current_phase, sender === 'st' ? null : sender.seat.playerId, input.conversationId, body, now]);
    const { rows } = await tx.query<{ channel_key: string }>('select channel_key from seats where game_id = $1', [gameId]);
    return { ring: [...rows.map(r => r.channel_key), game.st_channel_key] };
  });
}

const listNames = (names: string[]) =>
  names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** A private chat's members, in seat order. */
async function membersOf(tx: Db, gameId: string, conversationId: string): Promise<{ playerId: string; seatNumber: number; name: string }[]> {
  const { rows } = await tx.query<{ player_id: string; seat_number: number; display_name: string }>(
    `select m.player_id, s.seat_number, p.display_name from conversation_members m
     join conversations c on c.id = m.conversation_id
     join seats s on s.game_id = c.game_id and s.player_id = m.player_id
     join players p on p.id = m.player_id
     where c.id = $1 and c.game_id = $2 order by s.seat_number`, [conversationId, gameId]);
  return rows.map(r => ({ playerId: r.player_id, seatNumber: r.seat_number, name: r.display_name }));
}

/** Opens (or finds) the private chat between this player and 1 or 2 others. */
export async function openConversation(db: Db, gameId: string, seat: SeatRow, otherSeatIds: string[]): Promise<{ conversationId: string }> {
  if (seat.gameId !== gameId) throw new AppError('FORBIDDEN', 'Not in this game');
  const others = [...new Set(otherSeatIds)];
  if (others.length < 1 || others.length > 2 || others.length !== otherSeatIds.length || others.includes(seat.id) || !others.every(isUuid)) {
    throw new AppError('BAD_REQUEST', 'A private chat is you and 1 or 2 other players');
  }
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.play_mode !== 'online') throw new AppError('INVALID_STATE', 'Chat is for online games');
    if (game.status !== 'in_progress') throw new AppError('INVALID_STATE', 'The chat opens when the game starts');
    await requirePresentTraveller(tx, seat);
    const { rows: found } = await tx.query<{ player_id: string }>(
      'select player_id from seats where game_id = $1 and id = any($2::uuid[]) and traveller_departed_at is null', [gameId, others]);
    if (found.length !== others.length) throw new AppError('BAD_REQUEST', 'That player is not in this game');
    const players = [seat.playerId, ...found.map(f => f.player_id)].sort();
    await requireMatronNeighbors(tx, gameId, game.current_phase, players);
    // The same people keep one chat.
    const { rows: [same] } = await tx.query<{ id: string }>(
      `select c.id from conversations c join conversation_members m on m.conversation_id = c.id
       where c.game_id = $1 group by c.id
       having array_agg(m.player_id::text order by m.player_id::text) = $2::text[]`, [gameId, players]);
    if (same) return { conversationId: same.id };
    const { rows: [c] } = await tx.query<{ id: string }>('insert into conversations (game_id) values ($1) returning id', [gameId]);
    for (const p of players) await tx.query('insert into conversation_members (conversation_id, player_id) values ($1, $2)', [c.id, p]);
    return { conversationId: c.id };
  });
}

/** What this viewer may read, oldest first; only what comes after `afterId` if given. */
export async function messagesFor(
  db: Db, gameId: string, viewer: Viewer, afterId?: string,
): Promise<{ messages: ChatMessage[]; conversations: { id: string; memberSeatNumbers: number[] }[] }> {
  if (!isUuid(gameId)) throw new AppError('NOT_FOUND', 'Game not found');
  const after = afterId && isUuid(afterId) ? afterId : null;
  const { rows } = await db.query<{
    id: string; conversation_id: string | null; seat_number: number | null; sender_player_id: string | null; kind: ChatMessage['kind'];
    body: string; created_at: Date | string; phase: string | null;
  }>(
    `select m.id, m.conversation_id, s.seat_number, m.sender_player_id, m.kind::text as kind, m.body, m.created_at, m.phase::text as phase
     from chat_messages m left join seats s on s.game_id = m.game_id and s.player_id = m.sender_player_id
     where m.game_id = $1
       and (m.conversation_id is null or m.conversation_id in (
         select conversation_id from conversation_members where player_id = $3::uuid))
       and ($2::uuid is null or (m.created_at, m.id) > (select created_at, id from chat_messages where id = $2::uuid))
     order by m.created_at, m.id`,
    [gameId, after, viewer === 'st' ? null : viewer.seat.playerId]);
  // The Storyteller is never a member, so never reads a private word (the null matches nothing).
  const { rows: convs } = viewer === 'st' ? { rows: [] } : await db.query<{ id: string; seats: number[] }>(
    `select c.id, array_agg(s.seat_number order by s.seat_number) as seats
     from conversations c join conversation_members m on m.conversation_id = c.id
     join seats s on s.game_id = c.game_id and s.player_id = m.player_id
     where c.game_id = $1 and c.id in (select conversation_id from conversation_members where player_id = $2)
     group by c.id, c.created_at order by c.created_at`, [gameId, viewer.seat.playerId]);
  return {
    conversations: convs.map(c => ({ id: c.id, memberSeatNumbers: c.seats })),
    messages: rows.map(r => ({
      id: r.id, conversationId: r.conversation_id, senderSeatNumber: r.sender_player_id ? r.seat_number : null,
      fromStoryteller: r.sender_player_id === null && r.kind === 'message', kind: r.kind, body: r.body,
      sentAt: new Date(r.created_at).toISOString(), phase: r.phase,
    })),
  };
}
