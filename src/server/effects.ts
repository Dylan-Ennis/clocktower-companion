import { effectActiveIn } from '@/lib/characters/abilities/effects';
import { sourceNeeds } from '@/lib/characters/abilities/state';
import type { ActiveEffect, EffectKind } from '@/lib/characters/abilities/types';
import type { Db } from '@/server/db';

/**
 * The game's `status_effects` rows that are active in a phase, oldest phase first. Active only
 * means the phase is within the effect's lifetime: the poison of a dead Poisoner is still here,
 * and `liveEffects` and `isHealthy` (health.ts) decide what counts. During a night this includes
 * rows that tonight's confirmed steps have already written.
 *
 * A row saved before sources were recorded has a source player but no source character: its source
 * is the character that player had at that night's dusk.
 */
export async function loadActiveEffects(tx: Db, gameId: string, phase: string): Promise<ActiveEffect[]> {
  const { rows } = await tx.query<{
    phase: string; effect: EffectKind; ends_phase: string | null; seat_id: string; source_seat_id: string | null; source_character_id: string | null;
  }>(
    `select e.phase, e.effect::text as effect, e.ends_phase, s.id as seat_id, src.id as source_seat_id,
            coalesce(e.source_character_id, np.character_id) as source_character_id
     from status_effects e
     join seats s on s.game_id = e.game_id and s.player_id = e.player_id
     left join seats src on src.game_id = e.game_id and src.player_id = e.source_player_id
     left join night_prompts np on np.game_id = e.game_id and np.phase = e.phase and np.seat_id = src.id and np.kind = 'dusk'
     where e.game_id = $1
     order by substring(e.phase from 2)::int, e.phase like 'D%', e.id`,
    [gameId]);
  return rows
    .filter(r => effectActiveIn({ phase: r.phase, effect: r.effect, endsPhase: r.ends_phase }, phase))
    .map(r => ({
      seatId: r.seat_id, effect: r.effect, sourceSeatId: r.source_seat_id, sourceCharacterId: r.source_character_id,
      endsPhase: r.ends_phase, ...sourceNeeds(r.source_character_id, r.effect),
    }));
}
