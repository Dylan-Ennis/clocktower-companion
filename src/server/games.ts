import type { Db } from '@/server/db';
import { CUSTOM_SCRIPT_ID, customCharacters, getScript, playableScriptIds } from '@/lib/characters';
import { travellerType } from '@/lib/characters/travellers';
import { MAX_PLAYERS, MIN_PLAYERS, OFFICIAL_MIN_PLAYERS } from '@/lib/rules/setup';
import type { SetupDraft } from '@/lib/rules/validateSetup';
import { cleanName, hashSecret, newChannelKey, newRoomCode, newSecret, normalizeCode } from '@/server/codes';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { createPlayer, getPlayer, playerNamed, type PlayerSummary } from '@/server/players';
import { isForeignKeyViolation, isUniqueViolation, isUuid } from '@/server/sql';

export type PlayMode = 'in_person' | 'online';

export type PlayerChoice = { playerId: string } | { newName: string };

export interface SeatRow {
  id: string;
  gameId: string;
  playerId: string;
  seatNumber: number;
  displayName: string;
  releasedAt: string | null;
  currentCharacterId: string | null;
  isAlive: boolean;
  /** The seat's own doorbell channel name. */
  channelKey: string;
  /** Hash of the token that identified this phone (server-only; never sent to a client). */
  tokenHash: string;
}

interface GameRow {
  id: string;
  group_id: string;
  status: string;
  player_count: number;
  current_phase: string | null;
}

const SEAT_SELECT = `
  select s.id, s.game_id, s.player_id, s.seat_number, p.display_name, s.released_at,
         s.current_character_id, s.is_alive, s.channel_key, s.seat_token_hash
  from seats s join players p on p.id = s.player_id`;

type SeatDbRow = {
  id: string; game_id: string; player_id: string; seat_number: number; display_name: string;
  released_at: string | null; current_character_id: string | null; is_alive: boolean; channel_key: string; seat_token_hash: string;
};

const toSeat = (r: SeatDbRow): SeatRow => ({
  id: r.id,
  gameId: r.game_id,
  playerId: r.player_id,
  seatNumber: r.seat_number,
  displayName: r.display_name,
  releasedAt: r.released_at,
  currentCharacterId: r.current_character_id,
  isAlive: r.is_alive,
  channelKey: r.channel_key,
  tokenHash: r.seat_token_hash,
});

const NAME_CHANGED = 'That name was just changed. Pick your name again.';
/** A player merged away mid-request shows up as a foreign-key error: say so plainly. */
const friendlyMerge = (err: unknown): never => {
  if (isForeignKeyViolation(err)) throw new AppError('PLAYER_GONE', NAME_CHANGED);
  throw err;
};

export async function resolvePlayer(tx: Db, groupId: string, choice: PlayerChoice): Promise<PlayerSummary> {
  return 'playerId' in choice ? getPlayer(tx, groupId, choice.playerId) : createPlayer(tx, groupId, choice.newName);
}

export function requireAvailableScript(scriptId: string): void {
  if (!playableScriptIds(process.env.ALLOW_UNRELEASED_SCRIPTS === '1').includes(scriptId)) {
    throw new AppError('BAD_REQUEST', 'That script is not available yet');
  }
}

export function customRosterFor(scriptId: string, roleIds?: string[]): string[] | null {
  if (scriptId !== CUSTOM_SCRIPT_ID) {
    if (roleIds !== undefined) throw new AppError('BAD_REQUEST', 'Choose Custom to set the character list');
    return null;
  }
  const regular = new Set(customCharacters.map(role => role.id));
  if (!roleIds?.some(id => regular.has(id))) throw new AppError('BAD_REQUEST', 'Choose characters for the Custom script');
  if (new Set(roleIds).size !== roleIds.length || roleIds.some(id => !regular.has(id) && !travellerType(id))) {
    throw new AppError('BAD_REQUEST', 'Choose distinct characters and Travellers from the available roles');
  }
  return [...roleIds].sort();
}

export async function createGame(
  db: Db,
  input: {
    groupId: string; scriptId: string; playerCount: number; storyteller: PlayerChoice; isPractice: boolean;
    customRoleIds?: string[];
    /** "New game" after this one: the new game keeps its room code, so the table types nothing new. */
    previousGameId?: string;
    /** Online: votes on the phone and chat. "New game" keeps the earlier game's mode unless told. */
    playMode?: PlayMode;
  },
): Promise<{ gameId: string; roomCode: string; stCode: string }> {
  const script = getScript(input.scriptId); // throws for unknown scripts
  const customRoleIds = customRosterFor(script.id, input.customRoleIds);
  if (!Number.isInteger(input.playerCount) || input.playerCount < MIN_PLAYERS || input.playerCount > MAX_PLAYERS) {
    throw new AppError('BAD_REQUEST', `Player count must be ${MIN_PLAYERS} to ${MAX_PLAYERS}`);
  }
  // Under 5 players isn't an official game size, and a script not released yet isn't settled:
  // neither ever counts towards the group's stats.
  const isPractice = input.isPractice || input.playerCount < OFFICIAL_MIN_PLAYERS || !script.playable;
  let reuse: string | null = null;
  let playMode: PlayMode = input.playMode ?? 'in_person';
  if (input.previousGameId !== undefined) {
    const { rows: [prev] } = isUuid(input.previousGameId)
      ? await db.query<{ room_code: string; status: string; group_id: string; play_mode: PlayMode }>(
          'select room_code, status, group_id, play_mode::text as play_mode from games where id = $1', [input.previousGameId])
      : { rows: [] };
    if (!prev || prev.group_id !== input.groupId) throw new AppError('NOT_FOUND', 'Game not found');
    if (prev.status !== 'ended') throw new AppError('INVALID_STATE', 'Finish that game first');
    reuse = prev.room_code;
    playMode = input.playMode ?? prev.play_mode;
  }
  const stCode = newSecret();
  for (let attempt = 0; attempt < 10; attempt++) {
    // The earlier game's code first; if a running game has taken it since, a fresh one.
    const roomCode = attempt === 0 && reuse ? reuse : newRoomCode();
    try {
      return await db.transaction(async tx => {
        const storyteller = await resolvePlayer(tx, input.groupId, input.storyteller);
        const { rows: [game] } = await tx.query<{ id: string }>(
          `insert into games (group_id, room_code, st_code_hash, script_id, storyteller_player_id, player_count, is_practice, play_mode, logging_level, custom_role_ids)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
          // Online games record every vote: the phones cast them.
          [input.groupId, roomCode, hashSecret(stCode), input.scriptId, storyteller.id, input.playerCount, isPractice, playMode,
            playMode === 'online' ? 'full' : 'light', customRoleIds],
        );
        await logEvent(tx, {
          gameId: game.id, phase: null, actor: 'st', type: 'game_created',
          payload: {
            scriptId: input.scriptId, playerCount: input.playerCount, storytellerPlayerId: storyteller.id, isPractice, playMode,
            ...(customRoleIds ? { customRoleIds } : {}),
            ...(input.previousGameId ? { previousGameId: input.previousGameId } : {}),
          },
        });
        return { gameId: game.id, roomCode, stCode };
      }).catch(friendlyMerge);
    } catch (err) {
      // Room codes only need to be unique among active games; retry on a collision.
      if (!isUniqueViolation(err) || (err as { constraint?: string }).constraint === 'players_group_id_name_key_key') throw err;
    }
  }
  throw new Error('Could not allocate a unique room code');
}

export async function gameByRoomCode(
  db: Db,
  roomCode: string,
): Promise<{ id: string; groupId: string; status: string; playerCount: number } | null> {
  const { rows } = await db.query<GameRow>(
    `select id, group_id, status, player_count, current_phase from games where room_code = $1 and status <> 'ended'`,
    [normalizeCode(roomCode)],
  );
  const g = rows[0];
  return g ? { id: g.id, groupId: g.group_id, status: g.status, playerCount: g.player_count } : null;
}

async function openSeatNumber(tx: Db, gameId: string, playerCount: number): Promise<number> {
  const { rows: [open] } = await tx.query<{ seat_number: number }>(
    `select slot.n as seat_number from generate_series(1, $2::int) as slot(n)
     where not exists (select 1 from seats where game_id = $1 and seat_number = slot.n)
     order by slot.n limit 1`,
    [gameId, playerCount],
  );
  if (!open) throw new AppError('GAME_FULL', 'This game is full');
  return open.seat_number;
}

export async function joinGame(
  db: Db,
  input: { roomCode: string; player: PlayerChoice; existingSeatToken?: string },
): Promise<{ gameId: string; seatId: string; seatToken: string; player: PlayerSummary; resumed?: boolean }> {
  return db.transaction(async tx => {
    const found = await gameByRoomCode(tx, input.roomCode);
    if (!found) throw new AppError('NOT_FOUND', 'No game with that room code');
    // Lock the game row so seat numbers and the capacity check can't race.
    const { rows: [game] } = await tx.query<GameRow>(
      'select id, group_id, status, player_count, current_phase from games where id = $1 for update',
      [found.id],
    );
    const player = await resolvePlayer(tx, game.group_id, input.player);
    const seatToken = newSecret();

    const { rows: existing } = await tx.query<{ id: string; released_at: string | null; seat_token_hash: string; traveller_departed_at: Date | null }>(
      'select id, released_at, seat_token_hash, traveller_departed_at from seats where game_id = $1 and player_id = $2',
      [game.id, player.id],
    );
    if (existing[0]) {
      if (existing[0].traveller_departed_at) throw new AppError('INVALID_STATE', 'Ask the Storyteller to return this player to the game');
      // This phone already holds this seat (e.g. it closed the tab): hand the seat back unchanged.
      if (!existing[0].released_at && input.existingSeatToken && hashSecret(input.existingSeatToken) === existing[0].seat_token_hash) {
        return { gameId: game.id, seatId: existing[0].id, seatToken: input.existingSeatToken, player, resumed: true };
      }
      if (!existing[0].released_at) throw new AppError('ALREADY_SEATED', 'That name is already in this game. Ask the Storyteller.');
      await tx.query(
        'update seats set released_at = null, seat_token_hash = $2, channel_key = $3 where id = $1',
        [existing[0].id, hashSecret(seatToken), newChannelKey()],
      );
      await logEvent(tx, { gameId: game.id, phase: game.current_phase, actor: `seat:${existing[0].id}`, type: 'seat_reclaimed' });
      return { gameId: game.id, seatId: existing[0].id, seatToken, player };
    }

    if (game.status !== 'lobby') throw new AppError('GAME_NOT_IN_LOBBY', 'This game has already started');
    const seatNumber = await openSeatNumber(tx, game.id, game.player_count);

    const { rows: [seat] } = await tx.query<{ id: string }>(
      `insert into seats (game_id, player_id, seat_number, seat_token_hash, channel_key)
       values ($1, $2, $3, $4, $5) returning id`,
      [game.id, player.id, seatNumber, hashSecret(seatToken), newChannelKey()],
    );
    await logEvent(tx, { gameId: game.id, phase: null, actor: `seat:${seat.id}`, type: 'seat_joined', payload: { playerId: player.id, seatNumber } });
    return { gameId: game.id, seatId: seat.id, seatToken, player };
  }).catch(friendlyMerge);
}

export async function seatFromToken(db: Db, gameId: string, token: string | undefined): Promise<SeatRow | null> {
  if (!token || !isUuid(gameId)) return null;
  const { rows } = await db.query<SeatDbRow>(
    `${SEAT_SELECT} where s.game_id = $1 and s.seat_token_hash = $2 and s.released_at is null and s.traveller_departed_at is null`,
    [gameId, hashSecret(token)],
  );
  return rows[0] ? toSeat(rows[0]) : null;
}

export async function isStorytellerOf(db: Db, gameId: string, stCode: string | undefined): Promise<boolean> {
  if (!stCode || !isUuid(gameId)) return false;
  const { rows } = await db.query('select 1 from games where id = $1 and st_code_hash = $2', [gameId, hashSecret(stCode)]);
  return rows.length === 1;
}

export async function listSeats(db: Db, gameId: string): Promise<SeatRow[]> {
  const { rows } = await db.query<SeatDbRow>(`${SEAT_SELECT} where s.game_id = $1 and s.traveller_departed_at is null order by s.seat_number`, [gameId]);
  return rows.map(toSeat);
}

async function lockLobbySeating(tx: Db, gameId: string) {
  if (!isUuid(gameId)) throw new AppError('NOT_FOUND', 'Game not found');
  const { rows: [game] } = await tx.query<{
    status: string; player_count: number; st_channel_key: string; table_channel_key: string;
    group_id: string; storyteller_player_id: string | null;
  }>(`select status, player_count, st_channel_key, table_channel_key, group_id, storyteller_player_id
       from games where id = $1 for update`, [gameId]);
  if (!game) throw new AppError('NOT_FOUND', 'Game not found');
  if (game.status !== 'lobby' && game.status !== 'setup') {
    throw new AppError('INVALID_STATE', 'Seating can only be changed before the game starts');
  }
  return game;
}

/** Reserves a slot by name. The player claims it through the usual room-code flow. */
export async function addLobbyPlayer(
  db: Db, gameId: string, typedName: string,
): Promise<{ seatId: string; playerId: string; ring: string[] }> {
  const name = cleanName(typedName);
  return db.transaction(async tx => {
    const game = await lockLobbySeating(tx, gameId);
    const player = await playerNamed(tx, game.group_id, name) ?? await createPlayer(tx, game.group_id, name);
    const { rows: [existing] } = await tx.query('select 1 from seats where game_id = $1 and player_id = $2', [gameId, player.id]);
    if (existing || player.id === game.storyteller_player_id) {
      throw new AppError('ALREADY_SEATED', 'That name already has a place in this game');
    }
    const seatNumber = await openSeatNumber(tx, gameId, game.player_count);
    const { rows: [seat] } = await tx.query<{ id: string }>(
      `insert into seats (game_id, player_id, seat_number, seat_token_hash, channel_key, released_at)
       values ($1, $2, $3, $4, $5, now()) returning id`,
      [gameId, player.id, seatNumber, hashSecret(newSecret()), newChannelKey()],
    );
    if (game.status === 'setup') await tx.query("update games set status = 'lobby' where id = $1", [gameId]);
    await logEvent(tx, { gameId, phase: null, actor: 'st', type: 'seat_reserved', payload: { seatId: seat.id, playerId: player.id, seatNumber } });
    return { seatId: seat.id, playerId: player.id, ring: [game.st_channel_key, game.table_channel_key] };
  }).catch(friendlyMerge);
}

export async function resizeLobby(db: Db, gameId: string, playerCount: number): Promise<{ ring: string[] }> {
  if (!Number.isInteger(playerCount) || playerCount < MIN_PLAYERS || playerCount > MAX_PLAYERS) {
    throw new AppError('BAD_REQUEST', `Player count must be ${MIN_PLAYERS} to ${MAX_PLAYERS}`);
  }
  return db.transaction(async tx => {
    const game = await lockLobbySeating(tx, gameId);
    if (playerCount === game.player_count) return { ring: [] };
    const seats = await listSeats(tx, gameId);
    if (seats.some(seat => seat.seatNumber > playerCount)) {
      throw new AppError('BAD_REQUEST', 'Move or remove players in the seats you want to close first');
    }
    const { rows: [saved] } = await tx.query<{ draft: SetupDraft }>('select draft from game_setup_drafts where game_id = $1', [gameId]);
    if (saved) {
      const draft = saved.draft;
      const resized: SetupDraft = {
        ...draft,
        characterIds: Array.from({ length: playerCount }, (_, i) => draft.characterIds[i] ?? ''),
        redHerringSeatNumber: (draft.redHerringSeatNumber ?? 0) > playerCount ? null : draft.redHerringSeatNumber,
      };
      await tx.query('update game_setup_drafts set draft = $2::jsonb where game_id = $1', [gameId, JSON.stringify(resized)]);
    }
    await tx.query("update games set player_count = $2, status = 'lobby', is_practice = is_practice or $3 where id = $1",
      [gameId, playerCount, playerCount < OFFICIAL_MIN_PLAYERS]);
    await logEvent(tx, {
      gameId, phase: null, actor: 'st', type: 'lobby_resized', payload: { previousPlayerCount: game.player_count, playerCount },
    });
    return { ring: [game.st_channel_key, game.table_channel_key, ...seats.map(seat => seat.channelKey)] };
  });
}

export async function reorderSeats(db: Db, gameId: string, seatIdsInOrder: string[]): Promise<void> {
  await db.transaction(async tx => {
    await lockLobbySeating(tx, gameId);
    const current = await listSeats(tx, gameId);
    const same =
      seatIdsInOrder.length === current.length &&
      new Set(seatIdsInOrder).size === current.length &&
      current.every(s => seatIdsInOrder.includes(s.id));
    if (!same) throw new AppError('BAD_REQUEST', 'The new order must list every seat exactly once');
    await tx.query(
      `update seats set seat_number = v.n
       from unnest($2::uuid[], $3::int[]) as v(id, n)
       where seats.id = v.id and seats.game_id = $1`,
      [gameId, seatIdsInOrder, current.map(seat => seat.seatNumber)],
    );
    await logEvent(tx, { gameId, phase: null, actor: 'st', type: 'seats_reordered', payload: { seatIds: seatIdsInOrder } });
  });
}

/** Moves one player, swapping with the occupant when the destination is taken. */
export async function moveLobbySeat(db: Db, gameId: string, seatId: string, seatNumber: number): Promise<{ ring: string[] }> {
  if (!isUuid(seatId)) throw new AppError('NOT_FOUND', 'Seat not found');
  return db.transaction(async tx => {
    const game = await lockLobbySeating(tx, gameId);
    if (!Number.isInteger(seatNumber) || seatNumber < 1 || seatNumber > game.player_count) {
      throw new AppError('BAD_REQUEST', 'Choose a seat number in this game');
    }
    const { rows: [seat] } = await tx.query<{ seat_number: number }>(
      'select seat_number from seats where game_id = $1 and id = $2', [gameId, seatId],
    );
    if (!seat) throw new AppError('NOT_FOUND', 'Seat not found');
    if (seat.seat_number === seatNumber) return { ring: [] };

    const { rows: moved } = await tx.query<{ channel_key: string }>(
      `update seats set seat_number = case when id = $2 then $3::int else $4::int end
       where game_id = $1 and (id = $2 or seat_number = $3) returning channel_key`,
      [gameId, seatId, seatNumber, seat.seat_number],
    );
    if (game.status === 'setup') await tx.query(`update games set status = 'lobby' where id = $1`, [gameId]);
    await logEvent(tx, {
      gameId, phase: null, actor: 'st', type: 'seat_moved', payload: { seatId, fromSeatNumber: seat.seat_number, seatNumber },
    });
    return { ring: [game.st_channel_key, game.table_channel_key, ...moved.map(occupant => occupant.channel_key)] };
  });
}

/**
 * Removes a mistaken join before the game starts. The seats after it move up, and a name that
 * was created for this join and has no other history is forgotten too.
 */
export async function removeLobbySeat(db: Db, gameId: string, seatId: string): Promise<{ ring: string[] }> {
  if (!isUuid(seatId) || !isUuid(gameId)) throw new AppError('NOT_FOUND', 'Seat not found');
  return db.transaction(async tx => {
    const game = await lockLobbySeating(tx, gameId);
    const { rows: [seat] } = await tx.query<{ player_id: string; channel_key: string }>(
      'delete from seats where id = $1 and game_id = $2 returning player_id, channel_key', [seatId, gameId]);
    if (!seat) throw new AppError('NOT_FOUND', 'Seat not found');
    await tx.query(
      `update seats set seat_number = o.n
       from (select id, row_number() over (order by seat_number) as n from seats where game_id = $1) o
       where seats.id = o.id`,
      [gameId]);
    // A changed seat count makes any saved setup stale: back to the lobby.
    await tx.query(`update games set status = 'lobby' where id = $1 and status = 'setup'`, [gameId]);
    await tx.query('update game_setup set red_herring_player_id = null where game_id = $1 and red_herring_player_id = $2', [gameId, seat.player_id]);
    await tx.query(
      `delete from players p where p.id = $1
         and not exists (select 1 from seats s where s.player_id = p.id)
         and not exists (select 1 from games g where g.storyteller_player_id = p.id)`,
      [seat.player_id]);
    await logEvent(tx, { gameId, phase: null, actor: 'st', type: 'seat_removed', payload: { seatId } });
    const remaining = await listSeats(tx, gameId);
    return { ring: [game.st_channel_key, game.table_channel_key, seat.channel_key, ...remaining.map(s => s.channelKey)] };
  });
}

export async function releaseSeat(db: Db, gameId: string, seatId: string): Promise<void> {
  if (!isUuid(seatId)) throw new AppError('NOT_FOUND', 'Seat not found');
  await db.transaction(async tx => {
    const { rows } = await tx.query<{ current_phase: string | null }>(
      `update seats set released_at = now(), seat_token_hash = $3
       from games g where seats.id = $2 and seats.game_id = $1 and g.id = seats.game_id and seats.traveller_departed_at is null
       returning g.current_phase`,
      [gameId, seatId, hashSecret(newSecret())],
    );
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Seat not found');
    await logEvent(tx, { gameId, phase: rows[0].current_phase, actor: 'st', type: 'seat_released', payload: { seatId } });
  });
}
