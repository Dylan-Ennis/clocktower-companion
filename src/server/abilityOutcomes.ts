import { getCharacter } from '@/lib/characters';
import { imp } from '@/lib/characters/abilities/tb/imp';
import { monk } from '@/lib/characters/abilities/tb/monk';
import { poisoner } from '@/lib/characters/abilities/tb/poisoner';
import { ravenkeeper } from '@/lib/characters/abilities/tb/ravenkeeper';
import { scarletwoman } from '@/lib/characters/abilities/tb/scarletwoman';
import { slayer } from '@/lib/characters/abilities/tb/slayer';
import { virgin } from '@/lib/characters/abilities/tb/virgin';
import type { Db } from '@/server/db';

const roles = { monk, slayer, poisoner, virgin, ravenkeeper, imp, scarletWoman: scarletwoman };
export type AbilityOutcomeNames = Record<keyof typeof roles, string>;
export const ABILITY_OUTCOME_NAMES = Object.fromEntries(
  Object.entries(roles).map(([key, role]) => [key, getCharacter(role.id).name]),
) as AbilityOutcomeNames;

const METRICS = [
  'monks_dealt', 'monk_choices', 'monk_protections', 'monk_kills_blocked', 'monk_poisoned_choices',
  'slayers_dealt', 'slayer_shots', 'slayer_hits', 'slayer_other_shots',
  'poisoner_choices', 'poisons_applied', 'poisoned_actions_disabled',
  'virgin_executions', 'ravenkeepers_dealt', 'ravenkeeper_readings', 'ravenkeeper_true_readings',
  'imp_starpasses', 'scarlet_woman_takeovers',
] as const;

type Counts = Record<typeof METRICS[number], number>;
export type AbilityOutcomeTotals = Counts & { games: number };
type GameOutcomes = Counts & { game_id: string; room_code: string; is_practice: boolean };
export const ABILITY_OUTCOME_COLUMNS = ['game_id', 'room_code', 'is_practice', ...METRICS];

/** One row per selected, finished Trouble Brewing game. Uses the recorded effects and rulings. */
export async function abilityOutcomeRows(db: Db, gameIds: string[]): Promise<GameOutcomes[]> {
  if (gameIds.length === 0) return [];

  // Each lateral aggregate returns one row per game, so joining different logs cannot multiply their counts.
  const { rows } = await db.query<GameOutcomes>(
    `with role_ids as (
       select $2::text as monk, $3::text as slayer, $4::text as poisoner, $5::text as ravenkeeper, $6::text as imp
     )
     select g.id as game_id, g.room_code, g.is_practice,
            roster.*, night.*, effects.*, shots.*, day.*, readings.*, succession.*
     from games g cross join role_ids r
     cross join lateral (
       select count(*) filter (where starting_character_id = r.monk)::int as monks_dealt,
              count(*) filter (where starting_character_id = r.slayer)::int as slayers_dealt,
              count(*) filter (where starting_character_id = r.ravenkeeper)::int as ravenkeepers_dealt
       from seats where game_id = g.id
     ) roster
     cross join lateral (
       select count(*) filter (where s.starting_character_id = r.monk and a.character_id_used = r.monk
                               and a.target_1_id is not null)::int as monk_choices,
              count(*) filter (where a.character_id_used = r.imp and a.outcome = 'blocked_by_monk')::int as monk_kills_blocked,
              count(*) filter (where s.starting_character_id = r.monk and a.character_id_used = r.monk
                               and a.target_1_id is not null and a.was_poisoned
                               and a.ability_worked is false)::int as monk_poisoned_choices,
              count(*) filter (where s.starting_character_id = r.poisoner and a.character_id_used = r.poisoner
                               and a.target_1_id is not null)::int as poisoner_choices,
              count(*) filter (where a.was_poisoned and a.ability_worked is false and exists (
                select 1 from status_effects e
                left join seats source on source.game_id = e.game_id and source.player_id = e.source_player_id
                where e.game_id = a.game_id and e.phase = coalesce(a.phase, a.repeat_phase, a.after_swap_phase) and e.player_id = a.player_id
                  and e.effect = 'poisoned' and coalesce(e.source_character_id, source.starting_character_id) = r.poisoner
              ))::int as poisoned_actions_disabled
       from night_actions a left join seats s on s.game_id = a.game_id and s.player_id = a.player_id
       where a.game_id = g.id
     ) night
     cross join lateral (
       select count(*) filter (where e.effect = 'protected'
                               and coalesce(e.source_character_id, s.starting_character_id) = r.monk)::int as monk_protections,
              count(*) filter (where e.effect = 'poisoned'
                               and coalesce(e.source_character_id, s.starting_character_id) = r.poisoner)::int as poisons_applied
       from status_effects e left join seats s on s.game_id = e.game_id and s.player_id = e.source_player_id
       where e.game_id = g.id
     ) effects
     cross join lateral (
       select count(*) filter (where s.starting_character_id = r.slayer)::int as slayer_shots,
              count(*) filter (where s.starting_character_id = r.slayer and a.result = 'slayer_hit')::int as slayer_hits,
              count(*) filter (where s.starting_character_id <> r.slayer)::int as slayer_other_shots
       from day_abilities a join seats s on s.game_id = a.game_id and s.player_id = a.player_id
       where a.game_id = g.id and a.character_id = r.slayer and a.result in ('slayer_hit', 'slayer_miss')
     ) shots
     cross join lateral (
       select count(*)::int as virgin_executions from deaths where game_id = g.id and cause = 'virgin_trigger'
     ) day
     cross join lateral (
       select count(*)::int as ravenkeeper_readings,
              count(*) filter (where i.info_is_true = 'true')::int as ravenkeeper_true_readings
       from info_given i join seats s on s.game_id = i.game_id and s.player_id = i.player_id
       where i.game_id = g.id and s.starting_character_id = r.ravenkeeper and i.info_type = 'character'
         and i.released_at is not null
     ) readings
     cross join lateral (
       select count(*) filter (where cause = 'starpass')::int as imp_starpasses,
              count(*) filter (where cause = 'scarlet_woman')::int as scarlet_woman_takeovers
       from role_changes where game_id = g.id and to_character_id = r.imp
     ) succession
     where g.id = any($1::uuid[]) and g.status = 'ended' and g.script_id = 'trouble-brewing'
     order by g.ended_at, g.created_at, g.id`,
    [gameIds, monk.id, slayer.id, poisoner.id, ravenkeeper.id, imp.id],
  );
  return rows;
}

export function totalAbilityOutcomes(rows: GameOutcomes[]): AbilityOutcomeTotals {
  const counts = Object.fromEntries(METRICS.map(key => [key, rows.reduce((sum, row) => sum + row[key], 0)])) as Counts;
  return { games: rows.length, ...counts };
}
