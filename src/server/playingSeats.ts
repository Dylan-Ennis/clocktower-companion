import { getCharacter } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { actingCharacterFor, type NightSeat } from '@/lib/rules/nightChecklist';
import { duskPromptFor } from '@/lib/rules/prompts';
import { hashSecret, newSecret } from '@/server/codes';
import { recomputeBlock } from '@/server/day';
import type { Db } from '@/server/db';
import { appearsDeadSql } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { cancelOpenExile } from '@/server/exileRows';
import { duskWasSent, loadSnapshot, loadWakeFacts, lockNightGame, nightNumber, type NightGame, type Rings } from '@/server/nightLoad';
import { loadPromptHistory, releaseWaiting, writePrompt } from '@/server/nightPrompts';
import { isUuid } from '@/server/sql';

export async function refreshTravellerCount(tx: Db, gameId: string): Promise<void> {
  await tx.query(`update games set traveller_count = (select count(*) from seats
    where game_id = $1 and is_traveller and traveller_departed_at is null) where id = $1`, [gameId]);
}

export async function playingChannels(tx: Db, game: NightGame): Promise<string[]> {
  const { rows } = await tx.query<{ channel_key: string }>(
    'select channel_key from seats where game_id = $1 and traveller_departed_at is null', [game.id],
  );
  return [game.st_channel_key, game.table_channel_key, ...rows.map(seat => seat.channel_key)];
}

async function lockPlayingSeat(tx: Db, gameId: string, seatId: string) {
  const game = await lockNightGame(tx, gameId);
  const phase = game.current_phase;
  if (game.status !== 'in_progress' || !phase) throw new AppError('INVALID_STATE', 'The game is not running');
  if (!isUuid(seatId)) throw new AppError('BAD_REQUEST', 'Choose a player in this game');
  const { rows: [seat] } = await tx.query<{
    player_id: string; channel_key: string; departed_at: string | null; is_traveller: boolean;
    current_character_id: string; drunk_shown_character_id: string | null; is_alive: boolean; looks_dead: boolean;
  }>(`select s.player_id, s.channel_key, s.traveller_departed_at::text as departed_at, s.is_traveller,
             s.current_character_id, s.drunk_shown_character_id, s.is_alive, ${appearsDeadSql('s')} as looks_dead
      from seats s where s.game_id = $1 and s.id = $2`, [gameId, seatId]);
  if (!seat) throw new AppError('BAD_REQUEST', 'Choose a player in this game');
  return { game, phase, seat };
}

/** Removes a player from the circle and revokes their phone access, while retaining their game records. */
export async function removePlayingSeat(
  db: Db, gameId: string, seatId: string, options: { travellerOnly?: boolean } = {},
): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seat } = await lockPlayingSeat(tx, gameId, seatId);
    if (options.travellerOnly && !seat.is_traveller) throw new AppError('BAD_REQUEST', 'Choose a Traveller in this game');
    if (seat.departed_at) return { ring: [] };
    const isNight = phase.startsWith('N');
    const snapshot = isNight ? await loadSnapshot(tx, gameId, phase) : [];
    const removed = snapshot.find(s => s.seatId === seatId);
    await tx.query('update seats set traveller_departed_at = now(), released_at = now(), seat_token_hash = $2 where id = $1',
      [seatId, hashSecret(newSecret())]);
    await tx.query('update night_prompts set closed_at = now() where game_id = $1 and phase = $2 and seat_id = $3 and closed_at is null',
      [gameId, phase, seatId]);
    if (removed) await releaseWaiting(tx, gameId, phase, removed, snapshot.filter(s => s.seatId !== seatId), 'st');
    // Their answer goes with them: if they return, they answer again.
    await tx.query(
      'delete from exile_supports where player_id = $2 and exile_id in (select id from exiles where game_id = $1 and outcome is null)',
      [gameId, seat.player_id]);
    if (seat.is_traveller) {
      await refreshTravellerCount(tx, gameId);
      await cancelOpenExile(tx, gameId, seat.player_id);
    }
    if (!isNight) await recomputeBlock(tx, gameId, phase);
    await logEvent(tx, { gameId, phase, actor: 'st', type: seat.is_traveller ? 'traveller_departed' : 'seat_departed', payload: { seatId } });
    return { ring: [seat.channel_key, ...await playingChannels(tx, game)] };
  });
}

async function restoreNightSeat(tx: Db, gameId: string, phase: string, seat: NightSeat, departedAt: string): Promise<void> {
  if (!await duskWasSent(tx, gameId, phase)) return;
  const snapshot = await loadSnapshot(tx, gameId, phase);
  if (snapshot.some(s => s.seatId === seat.seatId)) {
    await tx.query(`update night_prompts set closed_at = null
      where game_id = $1 and phase = $2 and seat_id = $3 and closed_at = $4 and submitted_at is null`,
      [gameId, phase, seat.seatId, departedAt]);
    // The waiting phone may have been away when its source left.
    const { rows: [source] } = await tx.query<{ seatId: string; playerId: string; characterId: string }>(
      `select s.id as "seatId", s.player_id as "playerId", at_dusk.character_id as "characterId"
       from night_prompts p join seats s on s.id = p.waits_for_seat_id
       join night_prompts at_dusk on at_dusk.seat_id = s.id and at_dusk.game_id = p.game_id and at_dusk.phase = p.phase and at_dusk.kind = 'dusk'
       where p.game_id = $1 and p.phase = $2 and p.seat_id = $3 and p.released_at is null and s.traveller_departed_at is not null`,
      [gameId, phase, seat.seatId],
    );
    if (source) await releaseWaiting(tx, gameId, phase, source, snapshot, 'st');
    return;
  }
  const night = nightNumber(phase);
  const wakeFacts = await loadWakeFacts(tx, gameId, night);
  const history = await loadPromptHistory(tx, gameId, phase);
  const prompt = duskPromptFor(seat, night, wakeFacts.becameDemonTodaySeatId, { seats: [...snapshot, seat], ...history(seat), ...wakeFacts });
  const waitsFor = prompt.recordAs === 'night_action' && getCharacter(seat.characterId).team === 'demon'
    ? snapshot.find(s => s.realPrompt && moduleFor(s.characterId).demonWaitsForMe) : undefined;
  await writePrompt(tx, {
    gameId, phase, seatId: seat.seatId, kind: 'dusk', characterId: seat.characterId, actingCharacterId: actingCharacterFor(seat).id,
    aliveAtDusk: seat.aliveAtDusk, prompt, waitsForSeatId: waitsFor?.seatId,
  });
  if (waitsFor?.answered) await releaseWaiting(tx, gameId, phase, waitsFor, snapshot, 'st');
}

/** Returns the same seat, including its role, life, and history. The player claims it again by name. */
export async function restorePlayingSeat(db: Db, gameId: string, seatId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const { game, phase, seat } = await lockPlayingSeat(tx, gameId, seatId);
    if (!seat.departed_at) return { ring: [] };
    const isNight = phase.startsWith('N');
    if (!isNight) {
      await tx.query(`update nominations
        set voting_departures = voting_departures || jsonb_build_object($3::text, $4::timestamptz)
        where game_id = $1 and phase = $2 and voting_started_at is not null and voting_closed_at is null
          and $3::uuid = any(voting_order) and not (voting_departures ? $3::text)`,
      [gameId, phase, seatId, seat.departed_at]);
    }
    await tx.query('update seats set traveller_departed_at = null where id = $1', [seatId]);
    if (isNight) {
      await restoreNightSeat(tx, gameId, phase, {
        seatId, characterId: seat.current_character_id, drunkShownCharacterId: seat.drunk_shown_character_id,
        aliveAtDusk: seat.is_alive, looksDead: seat.looks_dead,
      }, seat.departed_at);
    } else {
      await recomputeBlock(tx, gameId, phase);
    }
    if (seat.is_traveller) await refreshTravellerCount(tx, gameId);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'seat_returned', payload: { seatId } });
    return { ring: await playingChannels(tx, game) };
  });
}
