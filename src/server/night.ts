import type { Db } from '@/server/db';
import { automaticEffects, buildNightState, drunkAt, judgedAt, standingAt } from '@/lib/characters/abilities/state';
import type { EffectKind } from '@/lib/characters/abilities/types';
import { actingCharacterFor, type NightSeat } from '@/lib/rules/nightChecklist';
import { duskPromptFor } from '@/lib/rules/prompts';
import { writeEffect } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { autoSendInfoAtDawn, dropInfoForTheDeadAtDawn, recheckInfoAtDawn } from '@/server/nightInfo';
import { becameDemonToday, loadNight, loadSnapshot, lockNightGame, nightNumber, requireNight, type NightGame, type Rings } from '@/server/nightLoad';
import { hasOutOfDateStep } from '@/server/steps';

// The rest of the server reads these from here.
export {
  actsAfterDemon, demonInPlay, executedToday, loadNight, loadSnapshot, lockNightGame, nightNumber, type NightGame, type Rings,
} from '@/server/nightLoad';

async function startPhase(tx: Db, gameId: string, from: string, to: string): Promise<void> {
  await tx.query('update phases set ended_at = now() where game_id = $1 and phase = $2', [gameId, from]);
  const { rows: [{ alive }] } = await tx.query<{ alive: number }>(
    'select count(*)::int as alive from seats where game_id = $1 and is_alive', [gameId]);
  await tx.query('insert into phases (game_id, phase, alive_count_at_start) values ($1, $2, $3)', [gameId, to, alive]);
  await tx.query('update games set current_phase = $2 where id = $1', [gameId, to]);
}

async function everyone(tx: Db, game: NightGame): Promise<string[]> {
  const { rows } = await tx.query<{ channel_key: string }>(
    'select channel_key from seats where game_id = $1 order by seat_number', [game.id]);
  return [...rows.map(r => r.channel_key), game.st_channel_key, game.table_channel_key];
}

/** The ST's Dusk: every seat gets exactly one prompt, all at once. */
export async function openNight(db: Db, gameId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');

    let phase: string;
    if (game.current_phase === 'N1') {
      const { rows } = await tx.query(`select 1 from night_prompts where game_id = $1 and phase = 'N1' limit 1`, [gameId]);
      if (rows.length) throw new AppError('INVALID_STATE', 'The night has already begun');
      phase = 'N1';
    } else if (game.current_phase.startsWith('D')) {
      phase = `N${nightNumber(game.current_phase) + 1}`;
      await startPhase(tx, gameId, game.current_phase, phase);
      // The day is over, and so is its timer.
      await tx.query('update games set day_timer_ends_at = null where id = $1', [gameId]);
    } else {
      throw new AppError('INVALID_STATE', 'The night has already begun');
    }
    const night = nightNumber(phase);

    const becameDemonTodaySeatId = await becameDemonToday(tx, gameId, night);

    const { rows: seats } = await tx.query<{
      id: string; current_character_id: string; drunk_shown_character_id: string | null; is_alive: boolean;
    }>(
      'select id, current_character_id, drunk_shown_character_id, is_alive from seats where game_id = $1 order by seat_number',
      [gameId],
    );
    for (const s of seats) {
      const seat: NightSeat = {
        seatId: s.id, characterId: s.current_character_id, drunkShownCharacterId: s.drunk_shown_character_id, aliveAtDusk: s.is_alive,
      };
      const prompt = duskPromptFor(seat, night, becameDemonTodaySeatId);
      await tx.query(
        `insert into night_prompts (game_id, phase, seat_id, kind, character_id, acting_character_id, alive_at_dusk,
                                    title, header, choose_count, allow_self, record_as)
         values ($1, $2, $3, 'dusk', $4, $5, $6, $7, $8, $9, $10, $11)`,
        [gameId, phase, s.id, s.current_character_id, actingCharacterFor(seat).id, s.is_alive,
          prompt.title, prompt.header, prompt.count, prompt.allowSelf, prompt.recordAs],
      );
    }
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'night_opened' });
    return { ring: await everyone(tx, game) };
  });
}

/**
 * The dawn release: every seat gets its card at the same moment. A Minion who became the Imp
 * tonight learns it; sent info is released; everyone else gets "Nothing new for you tonight".
 */
async function releaseDawnCards(tx: Db, gameId: string, phase: string): Promise<void> {
  // Written as a sentence so it looks like every other dawn card (a role token would stand out).
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_text, info_is_true, released_at)
     select rc.game_id, rc.phase, rc.player_id, 'role_reminder', rc.to_character_id,
            'You are now the ' || c.name || '. ' || c.ability_text, 'true', now()
     from role_changes rc join characters c on c.id = rc.to_character_id
     where rc.game_id = $1 and rc.phase = $2 and rc.cause = 'starpass'`,
    [gameId, phase]);
  await tx.query(
    'update info_given set released_at = now() where game_id = $1 and phase = $2 and released_at is null',
    [gameId, phase]);
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, info_text, released_at)
     select s.game_id, $2::text, s.player_id, 'nothing', 'Nothing new for you tonight.', now()
     from seats s
     where s.game_id = $1 and not exists (
       select 1 from info_given i
       where i.game_id = s.game_id and i.phase = $2::text and i.player_id = s.player_id
         -- Only a card released by this dawn counts. Anything shown earlier tonight (the
         -- Ravenkeeper's answer, a re-sent role) doesn't, so every phone still lights up now.
         and i.released_at = now()
     )`,
    [gameId, phase]);
}

/** The ST's Dawn: records tonight's effects, closes the prompts and starts the day. */
export async function dawn(db: Db, gameId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const snapshot = await loadSnapshot(tx, gameId, phase);
    if (snapshot.length === 0) throw new AppError('INVALID_STATE', 'Send the night prompts (Dusk) first');
    const night = await loadNight(tx, gameId, phase, snapshot);
    if (hasOutOfDateStep(night)) throw new AppError('INVALID_STATE', 'Check the steps marked out of date');
    const players = new Map(snapshot.map(s => [s.seatId, s.playerId]));

    for (const a of night.actions) {
      const step = night.steps.findIndex(s => s.action?.id === a.id);
      const state = buildNightState(night, step >= 0 ? judgedAt(night.steps, step) : night.steps.length);
      const stood = standingAt(state, a.seatId);
      await tx.query(
        'update night_actions set was_poisoned = $2, was_drunk = $3, ability_worked = coalesce(ability_worked, $4) where id = $1',
        [a.id, stood.poisonedBy !== null, drunkAt(state, a.seatId), stood.worked],
      );
    }

    // Confirmed steps saved their effects already. What is left is what each choice did by itself
    // (even if its source died later tonight) and the Storyteller's own poison calls.
    const automatic = automaticEffects(night);
    const save = (seatId: string, effect: EffectKind, from: Pick<Parameters<typeof writeEffect>[1], 'endsPhase' | 'sourcePlayerId' | 'sourceCharacterId' | 'stepActionId'>) =>
      writeEffect(tx, { gameId, phase, playerId: players.get(seatId)!, effect, ...from });
    for (const { effect: e, step } of automatic) {
      await save(e.seatId, e.effect, {
        endsPhase: e.endsPhase ?? null, sourcePlayerId: players.get(e.sourceSeatId ?? '') ?? null, sourceCharacterId: e.sourceCharacterId, stepActionId: step.action!.id,
      });
    }
    for (const [seatId, poisoned] of Object.entries(night.overrides)) {
      if (!poisoned || automatic.some(a => a.effect.effect === 'poisoned' && a.effect.seatId === seatId)) continue;
      await save(seatId, 'poisoned', { endsPhase: null, sourcePlayerId: null, sourceCharacterId: null, stepActionId: null });
    }

    await tx.query(
      'update night_prompts set closed_at = now() where game_id = $1 and phase = $2 and closed_at is null',
      [gameId, phase],
    );
    await dropInfoForTheDeadAtDawn(tx, gameId, phase, snapshot);
    await autoSendInfoAtDawn(tx, gameId, phase, snapshot);
    await recheckInfoAtDawn(tx, gameId, phase);
    await releaseDawnCards(tx, gameId, phase);
    await startPhase(tx, gameId, phase, `D${nightNumber(phase)}`);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'dawn' });
    return { ring: await everyone(tx, game) };
  });
}
