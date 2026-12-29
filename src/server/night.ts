import type { Db } from '@/server/db';
import { appearsDead } from '@/lib/characters/abilities/effects';
import { automaticEffects, buildNightState, drunkAt, judgedAt, standingAt } from '@/lib/characters/abilities/state';
import type { EffectKind } from '@/lib/characters/abilities/types';
import { CUSTOM_SCRIPT_ID, getCharacter, getScript, sourceScriptForCharacter } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { actingCharacterFor, type NightSeat } from '@/lib/rules/nightChecklist';
import { duskPromptFor } from '@/lib/rules/prompts';
import { bishopNeedsNominee, daySeats, extraDayOn, nominationsOn } from '@/server/day';
import { appearsDeadSql, writeEffect } from '@/server/effects';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { exileIsOpen } from '@/server/exileRows';
import { abilityGrants } from '@/server/travellerAbilityState';
import { autoSendInfoAtDawn, dropInfoForTheDeadAtDawn, recheckInfoAtDawn, tellChoicesAtDawn } from '@/server/nightInfo';
import { duskWasSent, impKillPlan, loadNight, loadSnapshot, loadWakeFacts, lockNightGame, needsImpRuling, nightNumber, requireNight, usesKillBox, wakesOnDeath, type NightGame, type Rings } from '@/server/nightLoad';
import { HIDDEN_PROMPT } from '@/server/nightPhone';
import { isRead } from '@/server/nightReview';
import { nightView, reconcileRavenkeeper } from '@/server/nightSt';
import { loadPromptHistory, writePrompt, writeRepeatPrompt } from '@/server/nightPrompts';
import { genericStep, hasOutOfDateStep, pendingImmediateChoice, resolvesImmediately, unsettledStep } from '@/server/steps';

// The rest of the server reads these from here.
export {
  actsAfterDemon, demonInPlay, executedToday, loadNight, loadSnapshot, lockNightGame, nightNumber, type NightGame, type Rings,
} from '@/server/nightLoad';

async function startPhase(tx: Db, gameId: string, from: string, to: string): Promise<void> {
  await tx.query('update phases set ended_at = now() where game_id = $1 and phase = $2', [gameId, from]);
  const { rows: [{ alive }] } = await tx.query<{ alive: number }>(
    'select count(*)::int as alive from seats where game_id = $1 and is_alive and traveller_departed_at is null', [gameId]);
  await tx.query('insert into phases (game_id, phase, alive_count_at_start) values ($1, $2, $3)', [gameId, to, alive]);
  await tx.query('update games set current_phase = $2 where id = $1', [gameId, to]);
}

async function everyone(tx: Db, game: NightGame): Promise<string[]> {
  const { rows } = await tx.query<{ channel_key: string }>(
    'select channel_key from seats where game_id = $1 and traveller_departed_at is null order by seat_number', [game.id]);
  return [...rows.map(r => r.channel_key), game.st_channel_key, game.table_channel_key];
}

/** The ST's Dusk: every seat gets exactly one prompt, all at once. */
export async function openNight(db: Db, gameId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');

    let phase: string;
    if (game.current_phase === 'N1') {
      if (await duskWasSent(tx, gameId, 'N1')) throw new AppError('INVALID_STATE', 'The night has already begun');
      phase = 'N1';
    } else if (game.current_phase.startsWith('D')) {
      const extraDay = await extraDayOn(tx, gameId, game.current_phase, game.script_id);
      if (extraDay?.endsOnPhase === game.current_phase) {
        throw new AppError('INVALID_STATE', 'The game ends today: end it on the end-game panel');
      }
      if (await exileIsOpen(tx, gameId)) throw new AppError('INVALID_STATE', 'Close the exile first');
      if (bishopNeedsNominee(await daySeats(tx, gameId, nightNumber(game.current_phase)),
        await nominationsOn(tx, gameId, game.current_phase))) {
        throw new AppError('INVALID_STATE', 'The Bishop needs a nomination from the Storyteller for a player on the opposite side');
      }
      phase = `N${nightNumber(game.current_phase) + 1}`;
      await startPhase(tx, gameId, game.current_phase, phase);
      // The day is over, and so is its timer.
      await tx.query('update games set day_timer_ends_at = null where id = $1', [gameId]);
    } else {
      throw new AppError('INVALID_STATE', 'The night has already begun');
    }
    const night = nightNumber(phase);

    const wakeFacts = await loadWakeFacts(tx, gameId, night);

    const { rows } = await tx.query<{
      id: string; current_character_id: string; drunk_shown_character_id: string | null; is_alive: boolean; looks_dead: boolean; traveller_type: string | null;
    }>(
      `select s.id, s.current_character_id, s.drunk_shown_character_id, s.is_alive, s.traveller_type, ${appearsDeadSql('s', 'at_dusk')} as looks_dead
       from seats s where s.game_id = $1 and s.traveller_departed_at is null order by s.seat_number`,
      [gameId],
    );
    const grants = await abilityGrants(tx, gameId, phase, rows.map(s => ({ seatId: s.id, characterId: s.current_character_id, travellerType: s.traveller_type })));
    const seats = rows.map((s): NightSeat => ({
      seatId: s.id, characterId: s.current_character_id, drunkShownCharacterId: s.drunk_shown_character_id, aliveAtDusk: s.is_alive,
      looksDead: s.looks_dead, ...grants.get(s.id),
    }));
    const historyOf = await loadPromptHistory(tx, gameId, phase);
    const asked = seats.map(seat => ({ seat, prompt: duskPromptFor(seat, night, wakeFacts.becameDemonTodaySeatId, { seats, ...historyOf(seat), ...wakeFacts }) }));
    // A Demon who is asked something tonight sees it only after this seat (the Lunatic, if they really
    // choose tonight) has chosen. The decoy never waits: it is no choice the Lunatic's could matter to.
    const demonWaitsFor = asked.find(a => a.prompt.recordAs === 'night_action' && moduleFor(a.seat.characterId).demonWaitsForMe)?.seat.seatId ?? null;
    for (const { seat, prompt } of asked) {
      const waits = prompt.recordAs === 'night_action' && getCharacter(seat.characterId).team === 'demon';
      await writePrompt(tx, {
        gameId, phase, seatId: seat.seatId, kind: 'dusk', characterId: seat.characterId, actingCharacterId: actingCharacterFor(seat).id,
        aliveAtDusk: seat.aliveAtDusk, prompt, waitsForSeatId: waits ? demonWaitsFor : null,
      });
      await writeRepeatPrompt(tx, gameId, phase, seat, prompt, historyOf(seat).used);
    }
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'night_opened' });
    return { ring: await everyone(tx, game) };
  });
}

/**
 * The dawn release: every seat gets its card at the same moment. A player the Demon passed itself
 * on to tonight (the Imp's Minion, the Fang Gu's Outsider) learns it, and so does a player whose side an ability changed (the Goon), dead or alive;
 * sent info is released; everyone else gets "Nothing new for you tonight".
 */
async function releaseDawnCards(tx: Db, gameId: string, phase: string): Promise<void> {
  // Written as a sentence so it looks like every other dawn card (a role token would stand out).
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_text, info_is_true, released_at)
     select rc.game_id, rc.phase, rc.player_id, 'role_reminder', rc.to_character_id,
            'You are now the ' || c.name || '. '
              || case when rc.from_alignment <> rc.to_alignment then 'You are ' || rc.to_alignment || ' now. ' else '' end || c.ability_text, 'true', now()
     from role_changes rc join characters c on c.id = rc.to_character_id
     where rc.game_id = $1 and rc.phase = $2 and rc.cause = 'starpass'`,
    [gameId, phase]);
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_text, info_is_true, released_at)
     select rc.game_id, rc.phase, rc.player_id, 'role_reminder', rc.to_character_id,
            'You are on the ' || s.current_alignment || ' team now. You are still the ' || c.name || '.', 'true', now()
     from role_changes rc join characters c on c.id = rc.to_character_id
     join seats s on s.game_id = rc.game_id and s.player_id = rc.player_id
     where rc.game_id = $1 and rc.phase = $2 and rc.cause = 'ability' and rc.from_character_id = rc.to_character_id and rc.from_alignment <> rc.to_alignment`,
    [gameId, phase]);
  await tx.query(
    'update info_given set released_at = now() where game_id = $1 and phase = $2 and released_at is null',
    [gameId, phase]);
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, info_text, released_at)
     select s.game_id, $2::text, s.player_id, 'nothing', 'Nothing new for you tonight.', now()
     from seats s
     where s.game_id = $1 and s.traveller_departed_at is null and not exists (
       select 1 from info_given i
       where i.game_id = s.game_id and i.phase = $2::text and i.player_id = s.player_id
         -- Only a card released by this dawn counts. Anything shown earlier tonight (the
         -- Ravenkeeper's answer, a re-sent role) doesn't, so every phone still lights up now.
         and i.released_at = now()
     )`,
    [gameId, phase]);
}

/**
 * The ST's Dawn: records tonight's effects, closes the prompts and starts the day. With
 * `requireRead` (the real button) every choice and every affected answer must have been read first;
 * one read but not confirmed then has no result: nobody dies.
 */
export async function dawn(db: Db, gameId: string, { requireRead = false } = {}): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const snapshot = await loadSnapshot(tx, gameId, phase);
    if (snapshot.length === 0 && !await duskWasSent(tx, gameId, phase)) {
      throw new AppError('INVALID_STATE', 'Send the night prompts (Dusk) first');
    }
    const { rows: held } = await tx.query(
      `select 1 from night_prompts np join seats s on s.id = np.seat_id
       where np.game_id = $1 and np.phase = $2 and np.closed_at is null and s.traveller_departed_at is null and ${HIDDEN_PROMPT} limit 1`,
      [gameId, phase],
    );
    if (held.length) throw new AppError('INVALID_STATE', 'The Demon’s prompt is still hidden. Release it first.');
    let night = await loadNight(tx, gameId, phase, snapshot);
    if (pendingImmediateChoice(night)) throw new AppError('INVALID_STATE', 'Finish the earlier night choices and rulings before dawn.');
    if (requireRead) {
      const unread = (await nightView(tx, gameId)).rows.flatMap(r => (r.kind === 'character' && !isRead(r) ? [getCharacter(r.actingAs).name] : []));
      if (unread.length) throw new AppError('INVALID_STATE', `Read these night steps before dawn: ${unread.join(', ')}.`);
    }
    if (!requireRead && needsImpRuling(night)) {
      throw new AppError('INVALID_STATE', 'Confirm the Imp’s choice before dawn.');
    }
    if (night.actions.some(a => a.kind !== 'repeat' && usesKillBox(a.actingAs) && a.outcome && impKillPlan(night, snapshot, a).outOfDate)) {
      // A game already in progress may still have the old locked kill and the later protection.
      if (!(await reconcileRavenkeeper(tx, game, phase, snapshot, night)).length) {
        throw new AppError('INVALID_STATE', 'The Imp’s result changed. Check the kill and confirm it again before dawn.');
      }
      night = await loadNight(tx, gameId, phase, snapshot);
    }
    const unsettled = unsettledStep(night);
    if (unsettled && (!requireRead || unsettled.suggestion.choices.some(c => c.kind === 'pick_twin'))) throw new AppError('INVALID_STATE', `Finish the ${getCharacter(unsettled.step.actingAs).name}’s step before dawn.`);
    if (hasOutOfDateStep(night)) throw new AppError('INVALID_STATE', 'Check the steps marked out of date');
    if (game.script_id === 'trouble-brewing') {
      const raven = night.steps.find(s => wakesOnDeath(s.actingAs) && !s.action);
      if (raven && buildNightState(night, night.steps.length).deaths?.some(d => d.seatId === raven.seatId)) {
        throw new AppError('INVALID_STATE', 'Wake the Ravenkeeper and finish their choice before dawn.');
      }
    }
    const players = new Map(snapshot.map(s => [s.seatId, s.playerId]));

    const judgedActions = night.actions.filter(action => {
      if (resolvesImmediately(action.actingAs) || moduleFor(action.actingAs).dayChoice || moduleFor(action.actingAs).resolve) return true;
      const script = game.script_id === CUSTOM_SCRIPT_ID ? sourceScriptForCharacter(action.actingAs) : getScript(game.script_id);
      return !script?.storytellerRulings;
    });
    for (const a of judgedActions) {
      const step = night.steps.findIndex(s => s.action?.id === a.id);
      // Made drunk by choosing whom they chose (the Goon), so not yet so just before their step.
      const turned = a.outcome !== null && step >= 0 && !!genericStep(night, step)?.turned;
      const state = buildNightState(night, step >= 0 ? judgedAt(night.steps, step) : night.steps.length);
      const stood = standingAt(state, a.seatId);
      await tx.query(
        'update night_actions set was_poisoned = $2, was_drunk = $3, ability_worked = coalesce(ability_worked, $4) where id = $1',
        [a.id, stood.poisonedBy !== null, turned || drunkAt(state, a.seatId), stood.worked],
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

    // Choosing is what spends a once-per-game ability, so an unconfirmed step still does that, and
    // only that. Not someone else's (the Fool's, whom an unconfirmed kill would have hit), nor what
    // the chooser's own death would have used up (a Zombuul who chose itself).
    for (const index of night.steps.keys()) {
      const g = genericStep(night, index);
      if (!g?.step.action || g.confirmed) continue;
      const { seatId, action } = g.step;
      if (appearsDead(seatId, g.suggestion.effects)) continue;
      for (const e of g.suggestion.effects.filter(x => x.effect === 'used' && x.seatId === seatId && x.sourceSeatId === seatId)) {
        await save(seatId, 'used', { endsPhase: null, sourcePlayerId: players.get(seatId)!, sourceCharacterId: e.sourceCharacterId, stepActionId: action!.id });
      }
    }

    await tx.query(
      'update night_prompts set closed_at = now() where game_id = $1 and phase = $2 and closed_at is null',
      [gameId, phase],
    );
    await dropInfoForTheDeadAtDawn(tx, gameId, phase, snapshot);
    await autoSendInfoAtDawn(tx, gameId, phase, snapshot, night);
    await tellChoicesAtDawn(tx, gameId, phase, night, snapshot);
    await recheckInfoAtDawn(tx, gameId, phase);
    await releaseDawnCards(tx, gameId, phase);
    await startPhase(tx, gameId, phase, `D${nightNumber(phase)}`);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'dawn' });
    return { ring: await everyone(tx, game) };
  });
}
