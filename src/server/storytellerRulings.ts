import { charactersForScript, getScript, TRAVELLER_ID, type Alignment } from '@/lib/characters';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { buildNightState, standingAt } from '@/lib/characters/abilities/state';
import { MAX_MESSAGE } from '@/server/chat';
import type { Db } from '@/server/db';
import { daySeats, recordRuledDeath, seatOf, undoRuledExecution } from '@/server/day';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { loadNight, loadSnapshot, lockNightGame, nightNumber, type NightGame, type Rings } from '@/server/nightLoad';
import { writeGainedPrompt } from '@/server/nightPrompts';
import { notifyRoleChange } from '@/server/roleChanges';
import { isUuid } from '@/server/sql';

export interface StorytellerMessage {
  id: string;
  phase: string;
  time: string;
  body: string;
  fromStoryteller: boolean;
}

export interface RulingsView {
  notes: Record<string, string>;
  executedSeatIds: string[];
  latestReplies: Record<string, string>;
}

interface RoleAssignment {
  seatId: string;
  characterId: string;
  alignment: Alignment;
}

export type Ruling =
  | { kind: 'roles'; changes: RoleAssignment[] }
  | { kind: 'note'; seatId: string; note: string }
  | { kind: 'death'; seatId: string; sourceSeatId?: string; cause: 'ability' | 'demon_kill' | 'other' }
  | { kind: 'death_effect'; seatId: string; targetSeatId: string | null }
  | { kind: 'execution'; seatId: string; sourceSeatId?: string }
  | { kind: 'undo_execution'; seatId: string };

interface RulingSeat {
  id: string;
  player_id: string;
  current_character_id: string;
  current_alignment: Alignment;
  channel_key: string;
}

async function rulingSeat(db: Db, gameId: string, seatId: string): Promise<RulingSeat> {
  if (!isUuid(seatId)) throw new AppError('NOT_FOUND', 'Seat not found');
  const { rows: [seat] } = await db.query<RulingSeat>(
    `select id, player_id, current_character_id, current_alignment, channel_key
     from seats where game_id = $1 and id = $2 and traveller_departed_at is null`,
    [gameId, seatId]);
  if (!seat) throw new AppError('NOT_FOUND', 'Seat not found');
  return seat;
}

function requireRulings(scriptId: string): void {
  if (!getScript(scriptId).storytellerRulings) throw new AppError('INVALID_STATE', 'Storyteller rulings are unavailable in this game');
}

function requireRunning(game: NightGame): string {
  requireRulings(game.script_id);
  if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');
  return game.current_phase;
}

export async function storytellerThread(db: Db, gameId: string, seatId: string): Promise<StorytellerMessage[]> {
  await rulingSeat(db, gameId, seatId);
  const { rows: [game] } = await db.query<{ script_id: string; status: string }>(
    'select script_id, status from games where id = $1', [gameId]);
  requireRulings(game.script_id);
  if (game.status !== 'in_progress' && game.status !== 'ended') return [];
  const { rows } = await db.query<StorytellerMessage>(
    `select id::text, phase, at as time, payload->>'body' as body, (actor = 'st') as "fromStoryteller"
     from events where game_id = $1 and type = 'storyteller_message' and payload->>'seatId' = $2 order by events.id`,
    [gameId, seatId]);
  return rows;
}

export async function sendStorytellerMessage(
  db: Db, gameId: string, seatId: string, raw: string, fromStoryteller: boolean,
): Promise<Rings> {
  const body = raw.trim();
  if (!body || body.length > MAX_MESSAGE) throw new AppError('BAD_REQUEST', `A message is 1 to ${MAX_MESSAGE} characters`);
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireRunning(game);
    const seat = await rulingSeat(tx, gameId, seatId);
    await logEvent(tx, {
      gameId, phase, actor: fromStoryteller ? 'st' : `seat:${seat.id}`,
      type: 'storyteller_message', payload: { seatId, body },
    });
    return { ring: [seat.channel_key, game.st_channel_key] };
  });
}

export async function storytellerNotes(db: Db, gameId: string): Promise<Record<string, string>> {
  const { rows } = await db.query<{ seat_id: string; note: string }>(
    `select distinct on (payload->>'seatId') payload->>'seatId' as seat_id, payload->>'note' as note
     from events where game_id = $1 and type = 'storyteller_note' order by payload->>'seatId', id desc`,
    [gameId]);
  return Object.fromEntries(rows.filter(row => row.note).map(row => [row.seat_id, row.note]));
}

export async function storytellerRulingsView(db: Db, gameId: string, phase: string): Promise<RulingsView> {
  const [notes, executed, replies] = await Promise.all([
    storytellerNotes(db, gameId),
    db.query<{ id: string }>(
      `select distinct s.id from seats s join day_abilities a on a.game_id = s.game_id and a.target_id = s.player_id
       where s.game_id = $1 and a.phase = $2 and a.result = 'storyteller_execution'`, [gameId, phase]),
    db.query<{ seat_id: string; message_id: string }>(
      `select distinct on (payload->>'seatId') payload->>'seatId' as seat_id, id::text as message_id
       from events where game_id = $1 and type = 'storyteller_message' and actor <> 'st'
       order by payload->>'seatId', id desc`, [gameId]),
  ]);
  return {
    notes, executedSeatIds: executed.rows.map(row => row.id),
    latestReplies: Object.fromEntries(replies.rows.map(row => [row.seat_id, row.message_id])),
  };
}

async function changeRoles(tx: Db, game: NightGame, phase: string, changes: RoleAssignment[]): Promise<Rings> {
  const { id: gameId, script_id: scriptId } = game;
  if (new Set(changes.map(change => change.seatId)).size !== changes.length) {
    throw new AppError('BAD_REQUEST', 'Only one change per seat can be made at a time');
  }
  const allowed = new Set(charactersForScript(scriptId, game.custom_role_ids).map(character => character.id));
  const assigned = [];
  for (const change of changes) {
    const seat = await rulingSeat(tx, gameId, change.seatId);
    if (seat.current_character_id === TRAVELLER_ID) throw new AppError('BAD_REQUEST', 'Manage this player in Travellers');
    if (!allowed.has(change.characterId)) throw new AppError('BAD_REQUEST', 'Choose a character on this script');
    if (change.characterId !== seat.current_character_id || change.alignment !== seat.current_alignment) assigned.push({ change, seat });
  }
  for (const { change, seat } of assigned) {
    // A choice alone doesn't change a role. Link a matching, single-seat ruling to the choice
    // so it takes effect in night order, retaining the old turn and any later prompt.
    const snapshot = phase.startsWith('N') && changes.length === 1 && change.characterId !== seat.current_character_id
      ? await loadSnapshot(tx, gameId, phase) : [];
    const night = snapshot.some(s => moduleOrNull(s.actingAs)?.changesCharacter)
      ? await loadNight(tx, gameId, phase, snapshot) : null;
    const index = night?.steps.findIndex(s => moduleOrNull(s.actingAs)?.changesCharacter && !s.confirmed
      && s.action?.targetSeatIds[0] === seat.id && s.action.targetCharacterId === change.characterId) ?? -1;
    const source = index < 0 ? null : night!.steps[index];
    if (source) {
      if (!standingAt(buildNightState(night!, index), source.seatId).worked) {
        throw new AppError('INVALID_STATE', 'That ability is impaired. Check the player’s health before changing the role.');
      }
      if (snapshot.some(s => s.seatId !== seat.id && s.characterId === change.characterId)) {
        throw new AppError('INVALID_STATE', 'That character is already in play.');
      }
      await tx.query("update night_actions set outcome = 'recorded', ability_worked = true where id = $1", [source.action!.id]);
    }
    await tx.query(
      `insert into role_changes (game_id, phase, player_id, from_character_id, to_character_id, from_alignment, to_alignment, cause, source_character_id, step_action_id)
       values ($1, $2, $3, $4, $5, $6, $7, 'ability', $8, $9)`,
      [gameId, phase, seat.player_id, seat.current_character_id, change.characterId, seat.current_alignment, change.alignment, source?.actingAs ?? null, source?.action?.id ?? null]);
    await tx.query(
      'update seats set current_character_id = $2, current_alignment = $3 where id = $1',
      [seat.id, change.characterId, change.alignment]);
    await notifyRoleChange(tx, gameId, phase, {
      seatId: seat.id, playerId: seat.player_id, alignment: change.alignment,
      characterId: change.characterId === seat.current_character_id ? null : change.characterId,
    });
    if (source) await writeGainedPrompt(tx, gameId, phase, scriptId, snapshot, {
      seatId: seat.id, characterId: change.characterId, actingAs: change.characterId, source: source.actingAs,
    });
  }
  if (assigned.length) {
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'storyteller_role_changes', payload: assigned.map(a => a.change) });
  }
  return { ring: [game.st_channel_key, ...assigned.map(({ seat }) => seat.channel_key)] };
}

export async function saveRuling(db: Db, gameId: string, ruling: Ruling, expectedPhase?: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireRunning(game);
    if (expectedPhase !== undefined && phase !== expectedPhase) {
      throw new AppError('INVALID_STATE', 'The phase changed. Review the ruling before trying again.');
    }
    switch (ruling.kind) {
      case 'roles':
        return changeRoles(tx, game, phase, ruling.changes);
      case 'note':
        await rulingSeat(tx, gameId, ruling.seatId);
        await logEvent(tx, { gameId, phase, actor: 'st', type: 'storyteller_note', payload: { seatId: ruling.seatId, note: ruling.note.trim() } });
        return { ring: [game.st_channel_key] };
      case 'death':
      case 'execution':
        return recordRuledDeath(tx, game, phase, {
          seatId: ruling.seatId, sourceSeatId: ruling.sourceSeatId, cause: ruling.kind === 'execution' ? 'execution' : ruling.cause,
        });
      case 'death_effect': {
        const seats = await daySeats(tx, gameId, nightNumber(phase));
        const choice = seatOf(seats, ruling.seatId).deathChoice;
        if (!choice) throw new AppError('INVALID_STATE', 'This player has no death effect to resolve.');
        const direction = ruling.targetSeatId ? choice.targets.indexOf(ruling.targetSeatId) : -1;
        if (ruling.targetSeatId && direction < 0) throw new AppError('INVALID_TARGETS', 'Choose one of the eligible players.');
        await logEvent(tx, {
          gameId, phase, actor: 'st', type: 'death_effect', payload: {
            seatId: ruling.seatId, deathId: choice.deathId, targetSeatId: ruling.targetSeatId, effect: choice.effect,
            ...(choice.effect === 'poisoned' && direction >= 0 ? { direction } : {}),
          },
        });
        return { ring: [game.st_channel_key] };
      }
      case 'undo_execution':
        return undoRuledExecution(tx, game, phase, ruling.seatId);
    }
  });
}
