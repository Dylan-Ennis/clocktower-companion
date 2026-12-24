import { charactersForScript, getCharacter, TRAVELLER_ID } from '@/lib/characters';
import { dayOf } from '@/lib/characters/abilities/effects';
import { deathOutcome } from '@/lib/characters/abilities/deaths';
import { isHealthy } from '@/lib/characters/abilities/health';
import {
  daySeats, everyone, executeLocked, executionDoneOn, killSeat, nominationsOn, recomputeBlock, seatOf, stateNow,
  type DaySeatRow, type ExecutionOptions,
} from '@/server/day';
import type { Db } from '@/server/db';
import { writeEffect } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { lockNightGame, nightNumber, type Rings } from '@/server/nightLoad';
import { refreshGrantedPrompt } from '@/server/nightPrompts';
import { saveTravellerUse, travellerUsed } from '@/server/travellerAbilityState';

export type TravellerAction =
  | { kind: 'bureaucrat' | 'thief' | 'gunslinger' | 'beggar'; seatId: string; targetSeatId: string; confirmedHand?: boolean }
  | { kind: 'matron'; seatId: string; pairs: readonly (readonly [string, string])[] }
  | { kind: 'judge'; seatId: string; nominationId: string; passes: boolean; execution?: ExecutionOptions }
  | { kind: 'deviant'; seatId: string; funny: boolean }
  | { kind: 'apprentice'; seatId: string; characterId: string }
  | { kind: 'bonecollector'; seatId: string; targetSeatId: string | null }
  | { kind: 'barista'; seatId: string; targetSeatId: string; mode: 'sober' | 'repeat' }
  | { kind: 'harlot'; seatId: string; targetSeatId: string }
  | { kind: 'harlot_consent'; seatId: string; accepts: boolean }
  | { kind: 'harlot_resolve'; seatId: string; dies: boolean; shownCharacterId?: string };

const NIGHT_ABILITIES = new Set<TravellerAction['kind']>([
  'bureaucrat', 'thief', 'apprentice', 'bonecollector', 'barista', 'harlot', 'harlot_consent', 'harlot_resolve',
]);

export async function harlotChoice(db: Db, gameId: string, phase: string, seatId: string) {
  const { rows: [row] } = await db.query<{ target_seat_id: string; accepts: boolean | null; resolved: boolean }>(
    `select target_seat_id, (detail->>'accepts')::boolean as accepts, coalesce((detail->>'resolved')::boolean, false) as resolved
     from traveller_ability_actions where game_id = $1 and phase = $2 and seat_id = $3 and ability = 'harlot'`, [gameId, phase, seatId]);
  return row ?? null;
}

export function requireTraveller(seats: DaySeatRow[], seatId: string, type: string): DaySeatRow {
  const seat = seatOf(seats, seatId);
  if (!seat.alive || seat.travellerType !== type) throw new AppError('BAD_REQUEST', 'That player does not hold this Traveller ability');
  return seat;
}

export async function requireUnused(db: Db, gameId: string, seatId: string, ability: string, phase?: string): Promise<void> {
  if (await travellerUsed(db, gameId, seatId, ability, phase)) throw new AppError('INVALID_STATE', 'This ability has already been used');
}

/** The same private card delivery used for clues. The caller rings only that seat and the Storyteller. */
export async function sendTravellerInfo(db: Db, gameId: string, phase: string, seat: DaySeatRow, text: string): Promise<void> {
  await db.query(
    "insert into info_given (game_id, phase, player_id, info_type, info_text, info_is_true, released_at)\n"
      + "values ($1, $2, $3, 'players', $4, 'n_a', clock_timestamp())", [gameId, phase, seat.playerId, text]);
}

async function gunslinger(
  tx: Db, gameId: string, phase: string, seats: DaySeatRow[], shooter: DaySeatRow, target: DaySeatRow, confirmedHand: boolean,
): Promise<void> {
  await requireUnused(tx, gameId, shooter.seatId, 'gunslinger', phase);
  const noms = await nominationsOn(tx, gameId, phase);
  const tallied = noms.filter(n => n.tallied_at).sort((a, b) => +new Date(a.tallied_at!) - +new Date(b.tallied_at!));
  const first = tallied[0];
  if (!first || tallied.length !== 1 || noms.some(n => n.id !== first.id && n.voting_started_at)
      || await executionDoneOn(tx, gameId, phase)) {
    throw new AppError('INVALID_STATE', 'The Gunslinger acts just after the first nomination vote is counted');
  }
  const { rows: [voter] } = await tx.query<{ voted_yes: boolean | null; count: number }>(
    "select (select voted_yes from votes where nomination_id = $1 and voter_id = $2) as voted_yes,\n"
      + "(select count(*)::int from votes where nomination_id = $1) as count", [first.id, target.playerId]);
  if (!(voter.voted_yes || (!voter.count && confirmedHand && !first.voting_started_at))) {
    throw new AppError('BAD_REQUEST', 'Choose a player who voted yes in the first vote');
  }
  await saveTravellerUse(tx, gameId, phase, shooter.seatId, 'gunslinger', target.seatId, { nominationId: first.id });
  const state = await stateNow(tx, gameId, phase, seats);
  if (!isHealthy(shooter, state.effects)) return;
  const result = deathOutcome({ seatId: target.seatId, cause: 'ability', sourceSeatId: shooter.seatId, sourceCharacterId: TRAVELLER_ID }, state);
  if (result.lands) await killSeat(tx, gameId, phase, target, 'ability', shooter.playerId, TRAVELLER_ID, state);
  else for (const e of result.extraEffects) {
    await writeEffect(tx, {
      gameId, phase, effect: e.effect, endsPhase: e.endsPhase ?? null, playerId: target.playerId,
      sourcePlayerId: target.playerId, sourceCharacterId: e.sourceCharacterId, stepActionId: null,
    });
  }
}

export async function applyTravellerAbility(
  db: Db, gameId: string, input: TravellerAction, playerSeatId?: string,
): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = game.current_phase;
    if (game.status !== 'in_progress' || !phase) throw new AppError('INVALID_STATE', 'The game is not running');
    const night = NIGHT_ABILITIES.has(input.kind);
    if (night !== phase.startsWith('N')) throw new AppError('INVALID_STATE', 'This ability is unavailable in this phase');
    const playerChooses = input.kind === 'bureaucrat' || input.kind === 'thief' || input.kind === 'harlot' || input.kind === 'bonecollector';
    if (playerSeatId && (input.kind === 'beggar' ? input.targetSeatId !== playerSeatId
      : !(input.kind === 'harlot_consent' || (playerChooses && input.seatId === playerSeatId)))) {
      throw new AppError('FORBIDDEN', 'This choice belongs to a different player');
    }
    if (input.kind === 'beggar' && game.play_mode === 'online' && !playerSeatId) {
      throw new AppError('FORBIDDEN', 'The donor gives their own token from their phone');
    }
    const seats = await daySeats(tx, gameId, nightNumber(phase));
    const actor = requireTraveller(seats, input.seatId, input.kind.startsWith('harlot') ? 'harlot' : input.kind);
    let ring = everyone(game, seats);
    switch (input.kind) {
      case 'bureaucrat':
      case 'thief': {
        const target = seatOf(seats, input.targetSeatId);
        if (target.seatId === actor.seatId) throw new AppError('BAD_REQUEST', 'Choose another player');
        await requireUnused(tx, gameId, actor.seatId, input.kind, phase);
        const state = await stateNow(tx, gameId, phase, seats);
        if (isHealthy(actor, state.effects)) await saveTravellerUse(tx, gameId, phase, actor.seatId, input.kind, target.seatId);
        else await saveTravellerUse(tx, gameId, phase, actor.seatId, input.kind, null);
        ring = [actor.channelKey, game.st_channel_key];
        break;
      }
      case 'gunslinger':
        await gunslinger(tx, gameId, phase, seats, actor, seatOf(seats, input.targetSeatId), input.confirmedHand === true);
        break;
      case 'beggar': {
        const donor = seatOf(seats, input.targetSeatId);
        if (donor.publiclyAlive || donor.ghostVoteUsed) throw new AppError('BAD_REQUEST', 'The donor needs an unused ghost vote');
        await tx.query('update seats set ghost_vote_used = true where id = $1', [donor.seatId]);
        await saveTravellerUse(tx, gameId, phase, actor.seatId, 'beggar', donor.seatId);
        const { rows: [person] } = await tx.query<{ display_name: string }>('select display_name from players where id = $1', [donor.playerId]);
        await sendTravellerInfo(tx, gameId, phase, actor, person.display_name + (donor.alignment === 'good' ? ' is Good.' : ' is Evil.'));
        break;
      }
      case 'matron': {
        await requireUnused(tx, gameId, actor.seatId, 'matron', phase);
        if (input.pairs.length < 1 || input.pairs.length > 3) throw new AppError('BAD_REQUEST', 'Choose one to three pairs');
        if ((await nominationsOn(tx, gameId, phase)).some(n => n.voting_started_at && !n.voting_closed_at)) {
          throw new AppError('INVALID_STATE', 'Wait for the vote to finish');
        }
        const found = seats.filter(s => !s.departedAt);
        for (const [left, right] of input.pairs) {
          const a = seatOf(found, left);
          const b = seatOf(found, right);
          if (a === b) throw new AppError('BAD_REQUEST', 'Choose two different seats for each swap');
          [a.seatNumber, b.seatNumber] = [b.seatNumber, a.seatNumber];
        }
        if (!actor.impaired) for (const s of found) await tx.query('update seats set seat_number = $2 where id = $1', [s.seatId, s.seatNumber]);
        await saveTravellerUse(tx, gameId, phase, actor.seatId, 'matron', null, { pairs: input.pairs });
        break;
      }
      case 'judge': {
        await requireUnused(tx, gameId, actor.seatId, 'judge');
        const noms = await nominationsOn(tx, gameId, phase);
        const nomination = noms.find(n => n.voting_started_at && !n.voting_closed_at) ?? noms.at(-1);
        if (!nomination || nomination.id !== input.nominationId || nomination.executed || nomination.judgment
            || !nomination.nominator_id || nomination.nominator_id === actor.playerId
            || nomination.additional_execution !== await executionDoneOn(tx, gameId, phase)) {
          throw new AppError('BAD_REQUEST', 'Choose the current nomination made by another player');
        }
        if (!actor.impaired) {
          const judgment = input.passes ? 'pass' : 'fail';
          await tx.query(
            "update nominations set judgment = $2, voting_closed_at = case when voting_started_at is not null then coalesce(voting_closed_at, now()) end,\n"
              + "  tallied_at = coalesce(tallied_at, clock_timestamp()) where id = $1", [nomination.id, judgment]);
          if (input.passes) {
            await tx.query('update nominations set on_the_block = (id = $3) where game_id = $1 and phase = $2 and additional_execution = $4',
              [gameId, phase, nomination.id, nomination.additional_execution]);
            await executeLocked(tx, gameId, phase, seats, { ...nomination, judgment },
              { scarletWomanTakesOver: false, survives: false, ...input.execution });
          } else {
            await recomputeBlock(tx, gameId, phase);
          }
        }
        await saveTravellerUse(tx, gameId, phase, actor.seatId, 'judge', null, { nominationId: nomination.id, passes: input.passes });
        break;
      }
      case 'deviant':
        await tx.query("delete from traveller_ability_actions where game_id = $1 and phase = $2 and seat_id = $3 and ability = 'deviant'",
          [gameId, phase, actor.seatId]);
        if (input.funny) await saveTravellerUse(tx, gameId, phase, actor.seatId, 'deviant');
        break;
      case 'apprentice': {
        await requireUnused(tx, gameId, actor.seatId, 'apprentice', phase);
        if (actor.abilityCharacterId) throw new AppError('INVALID_STATE', 'The Apprentice already gained an ability');
        const team = actor.alignment === 'good' ? 'townsfolk' : 'minion';
        const character = charactersForScript(game.script_id, game.custom_role_ids).find(c => c.id === input.characterId && c.team === team);
        if (!character) throw new AppError('BAD_REQUEST', 'Choose an ability on this script that suits the Apprentice’s alignment');
        const state = await stateNow(tx, gameId, phase, seats);
        const worked = isHealthy(actor, state.effects);
        await saveTravellerUse(tx, gameId, phase, actor.seatId, 'apprentice', null, { characterId: character.id, worked });
        if (worked) {
          await refreshGrantedPrompt(tx, gameId, phase, actor.seatId);
          await sendTravellerInfo(tx, gameId, phase, actor, 'You gained the ' + character.name + ' ability. ' + character.abilityText);
        }
        ring = [actor.channelKey, game.st_channel_key];
        break;
      }
      case 'bonecollector': {
        if (phase === 'N1') throw new AppError('INVALID_STATE', 'This ability begins on the second night');
        await requireUnused(tx, gameId, actor.seatId, 'bonecollector');
        const target = input.targetSeatId ? seatOf(seats, input.targetSeatId) : null;
        if (!target) break;
        if (target.publiclyAlive) throw new AppError('BAD_REQUEST', 'Choose a dead player');
        const state = await stateNow(tx, gameId, phase, seats);
        const worked = isHealthy(actor, state.effects);
        await saveTravellerUse(tx, gameId, phase, actor.seatId, 'bonecollector', target.seatId, { worked });
        if (worked) await refreshGrantedPrompt(tx, gameId, phase, target.seatId);
        ring = [actor.channelKey, target.channelKey, game.st_channel_key];
        break;
      }
      case 'barista': {
        await requireUnused(tx, gameId, actor.seatId, 'barista', phase);
        const target = seatOf(seats, input.targetSeatId);
        const state = await stateNow(tx, gameId, phase, seats);
        const worked = isHealthy(actor, state.effects);
        await saveTravellerUse(tx, gameId, phase, actor.seatId, 'barista', target.seatId, { mode: input.mode, worked });
        if (worked && input.mode === 'sober') {
          await writeEffect(tx, {
            gameId, phase, playerId: target.playerId, effect: 'sober', endsPhase: dayOf(nightNumber(phase)),
            sourcePlayerId: actor.playerId, sourceCharacterId: TRAVELLER_ID, stepActionId: null,
          });
          await sendTravellerInfo(tx, gameId, phase, target, 'The Barista made you sober and healthy. Your information is true until dusk.');
        }
        if (worked && input.mode === 'repeat') {
          await saveTravellerUse(tx, gameId, phase, actor.seatId, 'barista_repeat', target.seatId);
          await refreshGrantedPrompt(tx, gameId, phase, target.seatId);
          await sendTravellerInfo(tx, gameId, phase, target, 'The Barista lets you use your ability twice until dusk.');
        }
        ring = [target.channelKey, game.st_channel_key];
        break;
      }
      case 'harlot': {
        if (phase === 'N1') throw new AppError('INVALID_STATE', 'This ability begins on the second night');
        await requireUnused(tx, gameId, actor.seatId, 'harlot', phase);
        const target = seatOf(seats, input.targetSeatId);
        if (!target.publiclyAlive) throw new AppError('BAD_REQUEST', 'Choose a living player');
        await saveTravellerUse(tx, gameId, phase, actor.seatId, 'harlot', target.seatId);
        await sendTravellerInfo(tx, gameId, phase, target, 'The Harlot chose you. You can accept or decline on your phone.');
        ring = [actor.channelKey, target.channelKey, game.st_channel_key];
        break;
      }
      case 'harlot_consent': {
        const choice = await harlotChoice(tx, gameId, phase, actor.seatId);
        if (!choice || choice.resolved || choice.accepts !== null) throw new AppError('INVALID_STATE', 'There is no open request for consent');
        if ((playerSeatId && playerSeatId !== choice.target_seat_id) || (!playerSeatId && game.play_mode === 'online')) {
          throw new AppError('FORBIDDEN', 'The chosen player answers this request');
        }
        await tx.query(
          "update traveller_ability_actions set detail = detail || jsonb_build_object('accepts', $4::boolean) where game_id = $1 and phase = $2 and seat_id = $3 and ability = 'harlot'",
          [gameId, phase, actor.seatId, input.accepts]);
        ring = [seatOf(seats, choice.target_seat_id).channelKey, game.st_channel_key];
        break;
      }
      case 'harlot_resolve': {
        const choice = await harlotChoice(tx, gameId, phase, actor.seatId);
        if (!choice || choice.resolved || choice.accepts === null) throw new AppError('INVALID_STATE', 'Wait for the chosen player to answer');
        if (input.dies && !choice.accepts) throw new AppError('BAD_REQUEST', 'A player must agree before these deaths can occur');
        const target = seatOf(seats, choice.target_seat_id);
        const state = await stateNow(tx, gameId, phase, seats);
        const healthy = isHealthy(actor, state.effects);
        if (choice.accepts) {
          const shown = input.shownCharacterId ? charactersForScript(game.script_id, game.custom_role_ids).find(c => c.id === input.shownCharacterId) : undefined;
          if (input.shownCharacterId && (!shown || healthy)) throw new AppError('BAD_REQUEST', 'This information must match the chosen player');
          const { rows: [player] } = await tx.query<{ display_name: string; traveller_role: string | null }>(
            'select p.display_name, s.traveller_role from seats s join players p on p.id = s.player_id where s.id = $1', [target.seatId]);
          if (healthy || shown) await sendTravellerInfo(tx, gameId, phase, actor,
            player.display_name + ' is the ' + (shown?.name ?? player.traveller_role ?? getCharacter(target.characterId).name) + '.');
          if (healthy && input.dies) {
            for (const victim of new Set([actor, target])) {
              const death = { seatId: victim.seatId, cause: 'ability', sourceSeatId: actor.seatId, sourceCharacterId: TRAVELLER_ID } as const;
              const result = deathOutcome(death, state);
              if (result.lands) await killSeat(tx, gameId, phase, victim, death.cause, actor.playerId, TRAVELLER_ID, state);
              else for (const e of result.extraEffects) await writeEffect(tx, {
                gameId, phase, effect: e.effect, endsPhase: e.endsPhase ?? null, playerId: victim.playerId,
                sourcePlayerId: victim.playerId, sourceCharacterId: e.sourceCharacterId, stepActionId: null,
              });
            }
          }
        }
        await tx.query("update traveller_ability_actions set detail = detail || '{\"resolved\": true}'::jsonb where game_id = $1 and phase = $2 and seat_id = $3 and ability = 'harlot'",
          [gameId, phase, actor.seatId]);
        ring = [actor.channelKey, target.channelKey, game.st_channel_key];
        break;
      }
    }
    await logEvent(tx, { gameId, phase, actor: playerSeatId ? `seat:${playerSeatId}` : 'st', type: 'traveller_ability', payload: input });
    return { ring };
  });
}
