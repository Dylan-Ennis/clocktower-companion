import { effectActiveIn, phaseRank } from '@/lib/characters/abilities/effects';
import { sourceNeeds } from '@/lib/characters/abilities/state';
import type { ActiveEffect, EffectKind } from '@/lib/characters/abilities/types';
import type { Db } from '@/server/db';

/**
 * The game's `status_effects` rows that are active in a phase, oldest phase first. Active only
 * means the phase is within the effect's lifetime: the poison of a dead Poisoner is still here,
 * and `liveEffects` and `isHealthy` (health.ts) decide what counts. One thing they can't see from
 * the living is left out here: an effect that ended because its source died, when the source has been revived since. During a night this includes
 * rows that tonight's confirmed steps have already written.
 */
export async function loadActiveEffects(tx: Db, gameId: string, phase: string): Promise<ActiveEffect[]> {
  return (await activeRows(tx, gameId, phase, phaseRank(phase))).map(r => r.effect);
}

/** The active effects made before this phase: what a night starts with, without the rows its own steps wrote. */
export async function loadCarriedEffects(tx: Db, gameId: string, phase: string): Promise<ActiveEffect[]> {
  return (await activeRows(tx, gameId, phase, phaseRank(phase) - 1)).filter(r => phaseRank(r.phase) < phaseRank(phase)).map(r => r.effect);
}

/**
 * Saves one effect. `sourceCharacterId` is the character it comes from (null only for the
 * Storyteller's own call), `stepActionId` the night action whose step made it.
 */
export async function writeEffect(tx: Db, e: {
  gameId: string; phase: string; playerId: string; effect: EffectKind; endsPhase: string | null;
  sourcePlayerId: string | null; sourceCharacterId: string | null; stepActionId: string | null;
}): Promise<void> {
  await tx.query(
    `insert into status_effects (game_id, phase, player_id, effect, ends_phase, source_player_id, source_character_id, step_action_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [e.gameId, e.phase, e.playerId, e.effect, e.endsPhase, e.sourcePlayerId, e.sourceCharacterId, e.stepActionId]);
}

/**
 * A row saved before sources were recorded has a source player but no source character: its source
 * is the character that player had at that night's dusk. Revivals count through phase rank
 * `revivedBy`: the state builder handles tonight's own.
 */
async function activeRows(tx: Db, gameId: string, phase: string, revivedBy: number): Promise<{ phase: string; effect: ActiveEffect }[]> {
  const { rows } = await tx.query<{
    phase: string; effect: EffectKind; ends_phase: string | null; seat_id: string; source_seat_id: string | null; source_character_id: string | null;
    source_revived_in: string[];
  }>(
    `select e.phase, e.effect::text as effect, e.ends_phase, s.id as seat_id, src.id as source_seat_id,
            coalesce(e.source_character_id, np.character_id) as source_character_id,
            array(select r.phase::text from revivals r where r.game_id = e.game_id and r.player_id = e.source_player_id) as source_revived_in
     from status_effects e
     join seats s on s.game_id = e.game_id and s.player_id = e.player_id
     left join seats src on src.game_id = e.game_id and src.player_id = e.source_player_id
     left join night_prompts np on np.game_id = e.game_id and np.phase = e.phase and np.seat_id = src.id and np.kind = 'dusk'
     where e.game_id = $1
     order by substring(e.phase from 2)::int, e.phase like 'D%', e.id`,
    [gameId]);
  return rows
    .filter(r => effectActiveIn({ phase: r.phase, effect: r.effect, endsPhase: r.ends_phase }, phase))
    .filter(r => !(sourceNeeds(r.source_character_id, r.effect).needsLiveSource
      && r.source_revived_in.some(p => phaseRank(p) >= phaseRank(r.phase) && phaseRank(p) <= revivedBy)))
    .map(r => ({
      phase: r.phase,
      effect: {
        seatId: r.seat_id, effect: r.effect, sourceSeatId: r.source_seat_id, sourceCharacterId: r.source_character_id,
        endsPhase: r.ends_phase, ...sourceNeeds(r.source_character_id, r.effect),
      },
    }));
}
