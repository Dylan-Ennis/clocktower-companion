import { charactersForScript, getCharacter, TRAVELLER_ID, type Alignment } from '@/lib/characters';
import { effectActiveIn, UNTIL_REMOVED, type HandCondition } from '@/lib/characters/abilities/effects';
import { moduleFor, moduleOrNull } from '@/lib/characters/abilities/registry';
import { conditionsOf } from '@/lib/characters/abilities/state';
import type { EffectKind } from '@/lib/characters/abilities/types';
import { nameOf } from '@/lib/rules/infoHelpers';
import { shownTeamOf } from '@/lib/rules/setup';
import type { Db } from '@/server/db';
import { daySeats, everyone, killSeat, seatOf, stateNow } from '@/server/day';
import { appearsDeadSql, writeEffect } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { dropOwnNightInfo, loadInfoGrimoire } from '@/server/nightInfo';
import { loadSnapshot, lockNightGame, nightNumber, type NightGame, type Rings } from '@/server/nightLoad';
import { refreshGrantedPrompt, syncRevivedPrompts } from '@/server/nightPrompts';
import { reconcileRavenkeeper } from '@/server/nightSt';
import { isUuid } from '@/server/sql';
import { twinPairs } from '@/server/twinPairs';

/**
 * The Storyteller's overrides: whatever the app believes about a player, they can correct it. An
 * override changes only what it names, so no ability follows from it (a dead Demon has no successor)
 * and nothing ends the game. Each one is saved as a `storyteller_override` event with the old and the
 * new value, which tells it apart from everything the game did by itself.
 */
export type Override =
  | { kind: 'life'; seatId: string; alive: boolean }
  /** `shownCharacterId`: who the player thinks they are, for a character who believes they are another. */
  | { kind: 'role'; seatId: string; characterId: string; alignment: Alignment; shownCharacterId?: string }
  /** `seatId` holds the character that makes the pair; null ends the pair. */
  | { kind: 'twin'; seatId: string; otherSeatId: string | null }
  | { kind: 'condition'; seatId: string; condition: HandCondition; on: boolean }
  | { kind: 'red_herring'; seatId: string }
  | { kind: 'ghost_vote'; seatId: string; used: boolean };

interface Target {
  id: string; player_id: string; channel_key: string; is_alive: boolean; looks_dead: boolean; ghost_vote_used: boolean;
  current_character_id: string | null; current_alignment: Alignment | null; drunk_shown_character_id: string | null;
}

/** What to write in the log, and whose screens to refresh. Null: it was so already. */
type Change = { field: string; seat: Target; old: unknown; new: unknown; ring: string[] } | null;

async function targetOf(tx: Db, gameId: string, seatId: string): Promise<Target> {
  const { rows: [seat] } = !isUuid(seatId) ? { rows: [] } : await tx.query<Target>(
    `select s.id, s.player_id, s.channel_key, s.is_alive, ${appearsDeadSql('s')} as looks_dead, s.ghost_vote_used,
            s.current_character_id, s.current_alignment, s.drunk_shown_character_id
     from seats s where s.game_id = $1 and s.id = $2 and s.traveller_departed_at is null`, [gameId, seatId]);
  if (!seat) throw new AppError('NOT_FOUND', 'Seat not found');
  return seat;
}

/** Saves one override. `expectedPhase` is the phase on the Storyteller's screen (null before the start). */
export async function saveOverride(db: Db, gameId: string, o: Override, expectedPhase: string | null): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.status === 'ended') throw new AppError('INVALID_STATE', 'The game is over');
    const phase = game.status === 'in_progress' ? game.current_phase : null;
    if (phase !== expectedPhase) throw new AppError('INVALID_STATE', 'The phase changed. Check the change before trying again.');
    const seat = await targetOf(tx, gameId, o.seatId);
    if (phase === null && o.kind !== 'life') throw new AppError('INVALID_STATE', 'Start the game first. Until then, use the character setup.');
    const change = phase === null
      ? await lifeBeforeStart(tx, game, seat, (o as Extract<Override, { kind: 'life' }>).alive)
      : await apply(tx, game, phase, seat, o);
    if (!change) return { ring: [] };
    await logEvent(tx, {
      gameId, phase, actor: 'st', type: 'storyteller_override',
      payload: { field: change.field, seatId: change.seat.id, playerId: change.seat.player_id, old: change.old, new: change.new },
    });
    return { ring: [...new Set([game.st_channel_key, ...change.ring])] };
  });
}

async function apply(tx: Db, game: NightGame, phase: string, seat: Target, o: Override): Promise<Change> {
  switch (o.kind) {
    case 'life': return setLife(tx, game, phase, seat, o.alive);
    case 'role': return setRole(tx, game, phase, seat, o);
    case 'twin': return setTwin(tx, game, phase, seat, o.otherSeatId);
    case 'condition': return setCondition(tx, game, phase, seat, o.condition, o.on);
    case 'red_herring': return setRedHerring(tx, game, seat);
    case 'ghost_vote': {
      if (seat.is_alive && !seat.looks_dead) throw new AppError('BAD_REQUEST', 'Only a dead player has a ghost vote');
      if (seat.ghost_vote_used === o.used) return null;
      await tx.query('update seats set ghost_vote_used = $2 where id = $1', [seat.id, o.used]);
      const seats = await daySeats(tx, game.id, nightNumber(phase));
      return { field: 'ghost_vote', seat, old: seat.ghost_vote_used ? 'used' : 'ready', new: o.used ? 'used' : 'ready', ring: everyone(game, seats) };
    }
  }
}

// ---------------------------------------------------------------- dead or alive

/** Before the start there is no phase to hang a death on: `startGame` writes it when night 1 begins. */
async function lifeBeforeStart(tx: Db, game: NightGame, seat: Target, alive: boolean): Promise<Change> {
  if (seat.is_alive === alive) return null;
  await tx.query('update seats set is_alive = $2 where id = $1', [seat.id, alive]);
  const { rows } = await tx.query<{ channel_key: string }>('select channel_key from seats where game_id = $1', [game.id]);
  return { field: 'life', seat, old: alive ? 'dead' : 'alive', new: alive ? 'alive' : 'dead', ring: [...rows.map(r => r.channel_key), game.table_channel_key] };
}

/**
 * At night the phones and the night list go by who was alive at dusk (`alive_at_dusk`). An override
 * corrects that too, so it shows at once, and the player loses their turn or gets one.
 */
async function setLife(tx: Db, game: NightGame, phase: string, seat: Target, alive: boolean): Promise<Change> {
  const old = !seat.is_alive ? 'dead' : seat.looks_dead ? 'looks_dead' : 'alive';
  if (old === (alive ? 'alive' : 'dead')) return null;
  const seats = await daySeats(tx, game.id, nightNumber(phase));
  if (alive) {
    await tx.query('insert into revivals (game_id, phase, player_id) values ($1, $2, $3)', [game.id, phase, seat.player_id]);
    await tx.query("delete from status_effects where game_id = $1 and player_id = $2 and effect = 'appears_dead'", [game.id, seat.player_id]);
    await tx.query('update seats set is_alive = true, died_in_phase = null, death_cause = null where id = $1', [seat.id]);
  } else {
    await killSeat(tx, game.id, phase, seatOf(seats, seat.id), 'other', null, null);
  }
  if (phase.startsWith('N')) {
    const { rows: corrected } = await tx.query(
      `update night_prompts set alive_at_dusk = $4 where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'dusk' and alive_at_dusk <> $4 returning id`,
      [game.id, phase, seat.id, alive]);
    if (alive && corrected.length) await refreshGrantedPrompt(tx, game.id, phase, seat.id);
    if (!alive) await syncRevivedPrompts(tx, game.id, phase);
    await afterNightChange(tx, game, phase);
  }
  return { field: 'life', seat, old, new: alive ? 'alive' : 'dead', ring: everyone(game, seats) };
}

async function afterNightChange(tx: Db, game: NightGame, phase: string): Promise<void> {
  const snapshot = await loadSnapshot(tx, game.id, phase);
  if (snapshot.length) await reconcileRavenkeeper(tx, game, phase, snapshot);
}

// ---------------------------------------------------------------- the role

const the = (characterId: string) => `the ${getCharacter(characterId).name}`;

/** A private card on one phone, behind the usual "Tap to reveal". */
async function tell(tx: Db, gameId: string, phase: string, playerId: string, text: string, opts: { characterId?: string; isTrue?: boolean } = {}): Promise<void> {
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_text, info_is_true, released_at)
     values ($1, $2, $3, 'role_reminder', $4, $5, $6, now())`,
    [gameId, phase, playerId, opts.characterId ?? null, text, opts.isTrue === false ? 'false' : 'true']);
}

async function setRole(tx: Db, game: NightGame, phase: string, seat: Target, to: Extract<Override, { kind: 'role' }>): Promise<Change> {
  const from = seat.current_character_id;
  if (!from || from === TRAVELLER_ID) throw new AppError('BAD_REQUEST', 'Manage this player in Travellers');
  const allowed = new Map(charactersForScript(game.script_id, game.custom_role_ids).map(c => [c.id, c]));
  if (!allowed.has(to.characterId)) throw new AppError('BAD_REQUEST', 'Choose a character on this script');
  const shownTeam = shownTeamOf(to.characterId);
  const shown = shownTeam ? (to.shownCharacterId ?? null) : null;
  if (shownTeam && (!shown || allowed.get(shown)?.team !== shownTeam)) {
    throw new AppError('BAD_REQUEST', `Choose who ${the(to.characterId)} thinks they are`);
  }
  const old = { characterId: from, alignment: seat.current_alignment, shownCharacterId: shownTeamOf(from) ? seat.drunk_shown_character_id : null };
  const next = { characterId: to.characterId, alignment: to.alignment, shownCharacterId: shown };
  if (old.characterId === next.characterId && old.alignment === next.alignment && old.shownCharacterId === next.shownCharacterId) return null;

  if (old.characterId !== next.characterId || old.alignment !== next.alignment) {
    await tx.query(
      `insert into role_changes (game_id, phase, player_id, from_character_id, to_character_id, from_alignment, to_alignment, cause)
       values ($1, $2, $3, $4, $5, $6, $7, 'other')`,
      [game.id, phase, seat.player_id, old.characterId, next.characterId, old.alignment, next.alignment]);
  }
  await tx.query('update seats set current_character_id = $2, current_alignment = $3, drunk_shown_character_id = $4 where id = $1',
    [seat.id, next.characterId, next.alignment, shown]);
  if (phase.startsWith('N')) await giveTurnTonight(tx, game, phase, seat, next.characterId);

  // Someone who thinks they are another character hears only of that one, and of the side it is on.
  const told = getCharacter(shown ?? next.characterId);
  const side = shown ? told.defaultAlignment : next.alignment;
  const changed = old.characterId !== next.characterId || old.shownCharacterId !== shown;
  if (changed || !shown) {
    await tell(tx, game.id, phase, seat.player_id,
      changed ? `You are now ${the(told.id)}. You are ${side}. ${told.abilityText}` : `You are ${side} now. You are still ${the(told.id)}.`,
      { characterId: told.id, isTrue: !shown });
  }
  return { field: 'role', seat, old, new: next, ring: [seat.channel_key] };
}

/** The new character takes the turn tonight, unless the old one has used it: then that choice stands. */
async function giveTurnTonight(tx: Db, game: NightGame, phase: string, seat: Target, characterId: string): Promise<void> {
  const mine = (await loadSnapshot(tx, game.id, phase)).find(s => s.seatId === seat.id);
  if (!mine) return;
  const { rows: used } = await tx.query(
    `select 1 from night_actions where game_id = $1 and player_id = $2 and (phase = $3 or repeat_phase = $3 or after_swap_phase = $3) limit 1`,
    [game.id, seat.player_id, phase]);
  if (!used.length) {
    await dropOwnNightInfo(tx, game.id, phase, mine, 'role_overridden');
    await tx.query(
      `delete from night_prompts where game_id = $1 and phase = $2 and seat_id = $3 and kind <> 'dusk'`, [game.id, phase, seat.id]);
    await tx.query(
      `update night_prompts set character_id = $4 where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'dusk'`,
      [game.id, phase, seat.id, characterId]);
    await refreshGrantedPrompt(tx, game.id, phase, seat.id);
  }
  await afterNightChange(tx, game, phase);
}

// ---------------------------------------------------------------- attached states

async function setTwin(tx: Db, game: NightGame, phase: string, seat: Target, otherSeatId: string | null): Promise<Change> {
  const makers = charactersForScript(game.script_id, game.custom_role_ids).filter(c => moduleFor(c.id).hasTwin);
  if (!makers.length) throw new AppError('BAD_REQUEST', 'No character on this script makes twins');
  if (!makers.some(c => c.id === seat.current_character_id)) {
    throw new AppError('BAD_REQUEST', `One of the pair must be ${makers.map(c => the(c.id)).join(' or ')}. Change their role first.`);
  }
  const other = otherSeatId === null ? null : await targetOf(tx, game.id, otherSeatId);
  if (other && (other.id === seat.id || other.current_character_id === TRAVELLER_ID)) throw new AppError('BAD_REQUEST', 'Choose another player');
  if (other && other.current_alignment === seat.current_alignment) {
    throw new AppError('BAD_REQUEST', 'Twins are on opposite sides. Change one player’s team first.');
  }
  const seats = await daySeats(tx, game.id, nightNumber(phase));
  const now = (await twinPairs(tx, game.id, makers.map(c => c.id))).findLast(p => p.holder === seat.player_id);
  const before = seats.find(s => s.playerId === now?.other);
  if ((before?.seatId ?? null) === (other?.id ?? null)) return null;

  const ring = [seat.channel_key];
  if (before) {
    ring.push(before.channelKey);
    await tell(tx, game.id, phase, before.playerId, 'You no longer have a twin.');
  }
  if (!other) {
    await tell(tx, game.id, phase, seat.player_id, 'You no longer have a twin.');
  } else {
    ring.push(other.channel_key);
    const contextFor = await loadInfoGrimoire(tx, game.id, phase);
    for (const [me, twin] of [[seat, other], [other, seat]]) {
      const draft = { type: 'players' as const, playerSeatIds: [twin.id], characterId: twin.current_character_id! };
      const ctx = contextFor(me.id);
      await tell(tx, game.id, phase, me.player_id,
        moduleFor(seat.current_character_id!).stepInfoText?.(draft, ctx) ?? `Your twin is ${nameOf(ctx, twin.id)}.`);
    }
  }
  return { field: 'twin', seat, old: before?.seatId ?? null, new: other?.id ?? null, ring };
}

/** The phase before this one: D2 → N2, N3 → D2. */
const phaseBefore = (phase: string) => (phase.startsWith('D') ? `N${nightNumber(phase)}` : `D${nightNumber(phase) - 1}`);

/** Only the Storyteller's screen changes: a player is never told they are poisoned or drunk. */
async function setCondition(tx: Db, game: NightGame, phase: string, seat: Target, condition: HandCondition, on: boolean): Promise<Change> {
  const has = async () => conditionsOf(await stateNow(tx, game.id, phase, await daySeats(tx, game.id, nightNumber(phase))), seat.id)
    .find(c => c.kind === condition);
  if (!!(await has()) === on) return null;
  const isPoison = condition === 'poisoned';
  const tonight = async (value: boolean | null) => tx.query(
    `update night_prompts set st_poisoned = $4 where game_id = $1 and phase = $2 and seat_id = $3 and kind = 'dusk'`, [game.id, phase, seat.id, value]);
  if (on) {
    if (isPoison) await tonight(null);
    await writeEffect(tx, {
      gameId: game.id, phase, playerId: seat.player_id, effect: condition, endsPhase: UNTIL_REMOVED,
      sourcePlayerId: null, sourceCharacterId: null, stepActionId: null,
    });
  } else {
    if (isPoison) await tonight(false);
    const { rows } = await tx.query<{ id: string; phase: string; ends_phase: string | null; source: string | null }>(
      `select id, phase, ends_phase, source_character_id as source from status_effects
       where game_id = $1 and player_id = $2 and effect::text = $3`, [game.id, seat.player_id, condition]);
    for (const r of rows) {
      const permanent = !!r.source && moduleOrNull(r.source)?.effectTraits?.[condition as EffectKind]?.permanent;
      if (!effectActiveIn({ phase: r.phase, effect: condition, endsPhase: r.ends_phase, permanent }, phase)) continue;
      // It was there until now, so an older row keeps its past; one made in this very phase goes.
      if (r.phase === phase) await tx.query('delete from status_effects where id = $1', [r.id]);
      else await tx.query('update status_effects set ends_phase = $2 where id = $1', [r.id, phaseBefore(phase)]);
    }
    const left = await has();
    if (left) {
      throw new AppError('INVALID_STATE', left.bySeatId === seat.id
        ? 'That comes from their own role. Change their role instead.'
        : `That comes from ${left.by ? the(left.by) : 'a role'}’s ability, which is still working. Change that player instead.`);
    }
  }
  if (phase.startsWith('N')) await afterNightChange(tx, game, phase);
  return { field: condition, seat, old: !on, new: on, ring: [] };
}

async function setRedHerring(tx: Db, game: NightGame, seat: Target): Promise<Change> {
  if (!charactersForScript(game.script_id, game.custom_role_ids).some(c => moduleFor(c.id).needsRedHerring)) {
    throw new AppError('BAD_REQUEST', 'No character on this script has a red herring');
  }
  const { rows: [was] } = await tx.query<{ player_id: string | null; seat_id: string | null }>(
    `select gs.red_herring_player_id as player_id, s.id as seat_id from game_setup gs
     left join seats s on s.game_id = gs.game_id and s.player_id = gs.red_herring_player_id where gs.game_id = $1`, [game.id]);
  if (was?.player_id === seat.player_id) return null;
  await tx.query('update game_setup set red_herring_player_id = $2 where game_id = $1', [game.id, seat.player_id]);
  return { field: 'red_herring', seat, old: was?.seat_id ?? null, new: seat.id, ring: [] };
}

