import { characterNightOrder, getCharacter, TRAVELLER_ID } from '@/lib/characters';
import { effectActiveIn, HAND_CONDITIONS, phaseRank } from '@/lib/characters/abilities/effects';
import { endedByRevival } from '@/lib/characters/abilities/health';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { sourceNeeds } from '@/lib/characters/abilities/state';
import type { ActiveEffect, EffectKind } from '@/lib/characters/abilities/types';
import type { Db } from '@/server/db';

/**
 * The game's `status_effects` rows that are active in a phase, oldest phase first. Active only
 * means the phase is within the effect's lifetime: the poison of a dead Poisoner is still here,
 * and `liveEffects` and `isHealthy` (health.ts) decide what counts. One thing they can't see from
 * the living is left out here: an effect that a revival since then has ended (`endedByRevival`).
 * During a night this includes rows that tonight's confirmed steps have already written.
 */
export async function loadActiveEffects(tx: Db, gameId: string, phase: string): Promise<ActiveEffect[]> {
  return (await activeRows(tx, gameId, phase, phaseRank(phase))).map(r => r.effect);
}

/** The active effects made before this phase, or by the Storyteller's hand in it: what a night starts with, without the rows its own steps wrote. */
export async function loadCarriedEffects(tx: Db, gameId: string, phase: string): Promise<ActiveEffect[]> {
  return (await activeRows(tx, gameId, phase, phaseRank(phase) - 1))
    .filter(r => phaseRank(r.phase) < phaseRank(phase) || r.effect.effect === 'sober' || r.byHand).map(r => r.effect);
}

/**
 * SQL: whether the `deaths` row `d` still stands, that is, the Storyteller has not since brought the
 * player back by hand. Such a revival has no source and no step. A character's own revival is no
 * part of this: the night's steps say what came after what.
 */
export const DEATH_STANDS_SQL = `not exists (select 1 from revivals hr where hr.game_id = d.game_id and hr.player_id = d.player_id
  and hr.source_character_id is null and hr.step_action_id is null and hr.created_at > d.created_at)`;

const PLAIN_ALIAS = /^[a-z_][a-z0-9_]*$/;

/**
 * SQL: whether the `seats` row `alias` looks dead while the player is really alive (the Zombuul
 * after its first death). 'at_dusk', for a night in progress: whether the table already took them
 * for dead when it began. A death that only seemed to happen tonight does not show yet, and a real
 * one tonight changes nothing, so this asks nothing about who is alive now. The alias becomes part of the query, so
 * only a plain name written in the code is taken, never anything from outside.
 */
export function appearsDeadSql(alias: string, when: 'now' | 'at_dusk' = 'now'): string {
  if (!PLAIN_ALIAS.test(alias)) throw new Error(`Not a plain table alias: ${alias}`);
  const beforeTonight = `and ad.phase is distinct from (select g_ad.current_phase from games g_ad where g_ad.id = ${alias}.game_id)`;
  return `(${when === 'now' ? `${alias}.is_alive and ` : ''}exists (select 1 from status_effects ad where ad.game_id = ${alias}.game_id and ad.player_id = ${alias}.player_id
    and ad.effect = 'appears_dead' ${when === 'at_dusk' ? beforeTonight : ''}))`;
}

/**
 * SQL: whether the table knows the player of the `seats` row `alias` as alive: really alive, and not
 * only seeming dead. By day; at night the table still goes by dusk (`publiclyAlive` in table.ts).
 */
export function publiclyAliveSql(alias: string): string {
  return `(${alias}.is_alive and not ${appearsDeadSql(alias)})`;
}

/**
 * Saves one effect. `sourceCharacterId` is the character it comes from (null only for the
 * Storyteller's own call), `stepActionId` the night action whose step made it.
 */
export async function writeEffect(tx: Db, e: {
  gameId: string; phase: string; playerId: string; effect: EffectKind; endsPhase: string | null;
  sourcePlayerId: string | null; sourceCharacterId: string | null; stepActionId: string | null;
}): Promise<string> {
  const { rows: [saved] } = await tx.query<{ id: string }>(
    `insert into status_effects (game_id, phase, player_id, effect, ends_phase, source_player_id, source_character_id, step_action_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [e.gameId, e.phase, e.playerId, e.effect, e.endsPhase, e.sourcePlayerId, e.sourceCharacterId, e.stepActionId]);
  return saved.id;
}

/**
 * Where in its phase a row was made: the night order of the character whose step wrote it. A row
 * with no step (made by hand, or by the code before steps) comes before that phase's steps. It goes
 * by the character the player acted as, so a Lunatic's rows sort at the shown Demon's place and not
 * at their own (`nightOrderFor`).
 */
export function stepOrder(phase: string, actingCharacterId: string | null, scriptId?: string): number {
  if (actingCharacterId === null) return -1;
  const c = getCharacter(actingCharacterId);
  return characterNightOrder(c, phase === 'N1' ? 1 : 2, scriptId) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * A row saved before sources were recorded has a source player but no source character: its source
 * is the character that player had at that night's dusk. Revivals count through phase rank
 * `revivedBy` (the state builder handles tonight's own), and only for effects made before them.
 * One the Storyteller made by hand ends nothing: it corrects who is alive, and no more.
 */
async function activeRows(tx: Db, gameId: string, phase: string, revivedBy: number): Promise<{ phase: string; effect: ActiveEffect; byHand: boolean }[]> {
  const { rows } = await tx.query<{
    phase: string; effect: EffectKind; ends_phase: string | null; seat_id: string; source_seat_id: string | null; source_character_id: string | null;
    acting: string | null; step_action_id: string | null;
    script_id: string;
    track_use_phase: boolean; intrinsic_sober: boolean;
    revivals: { phase: string; seat_id: string; acting: string | null; step_action_id: string | null }[];
  }>(
    `select e.phase, e.effect, e.ends_phase, s.id as seat_id, src.id as source_seat_id, e.intrinsic_sober,
            coalesce(e.source_character_id, np.character_id) as source_character_id, a.character_id_used as acting, e.step_action_id, g.script_id,
            e.effect = 'used' and exists (
              select 1 from traveller_ability_actions t where t.game_id = e.game_id and t.ability = 'barista_repeat'
                and t.phase = $2 and t.target_seat_id = s.id
            ) as track_use_phase,
            (select coalesce(json_agg(json_build_object('phase', r.phase, 'seat_id', rs.id, 'acting', ra.character_id_used,
                                                       'step_action_id', r.step_action_id)), '[]'::json)
             from revivals r join seats rs on rs.game_id = r.game_id and rs.player_id = r.player_id
             left join night_actions ra on ra.id = r.step_action_id
             where r.game_id = e.game_id and r.source_character_id is not null and r.player_id in (e.player_id, e.source_player_id)) as revivals
     from (
       select e.id, e.game_id, e.phase, e.player_id, e.effect::text as effect, e.ends_phase,
              e.source_player_id, e.source_character_id, e.step_action_id, false as intrinsic_sober
       from status_effects e where e.game_id = $1
       union all
       select b.id, b.game_id, $3::phase_label, b.player_id, 'sober', null, b.player_id, '${TRAVELLER_ID}', null, true
       from seats b where b.game_id = $1 and b.traveller_type = 'beggar' and b.traveller_departed_at is null
     ) e
     join games g on g.id = e.game_id
     left join night_actions a on a.id = e.step_action_id
     join seats s on s.game_id = e.game_id and s.player_id = e.player_id
     left join seats src on src.game_id = e.game_id and src.player_id = e.source_player_id
     left join night_prompts np on np.game_id = e.game_id and np.phase = e.phase and np.seat_id = src.id and np.kind = 'dusk'
     where e.game_id = $1
     order by substring(e.phase from 2)::int, e.phase like 'D%', e.id`,
    [gameId, `N${phase.slice(1)}`, phase]);
  type Position = { phase: string; acting: string | null; step_action_id: string | null };
  const madeBefore = (made: Position, revival: Position, scriptId: string) => {
    // A confirmed step revives its targets before it creates any new effects.
    if (made.step_action_id !== null && made.step_action_id === revival.step_action_id) return false;
    return (phaseRank(made.phase) - phaseRank(revival.phase)
      || stepOrder(made.phase, made.acting, scriptId) - stepOrder(revival.phase, revival.acting, scriptId)) <= 0;
  };
  return rows
    .filter(r => effectActiveIn({
      phase: r.phase, effect: r.effect, endsPhase: r.ends_phase,
      permanent: !!r.source_character_id && moduleOrNull(r.source_character_id)?.effectTraits?.[r.effect]?.permanent,
    }, phase))
    .map(r => ({
      row: r,
      effect: {
        seatId: r.seat_id, effect: r.effect, sourceSeatId: r.source_seat_id, sourceCharacterId: r.source_character_id,
        ...(r.track_use_phase ? { usedInPhase: r.phase } : {}),
        endsPhase: r.ends_phase, ...(r.effect === 'sober' ? { needsLiveSource: true, needsHealthySource: !r.intrinsic_sober }
          : sourceNeeds(r.source_character_id, r.effect)),
      },
    }))
    .filter(({ row, effect }) => row.intrinsic_sober
      || !row.revivals.some(v => phaseRank(v.phase) <= revivedBy && madeBefore(row, v, row.script_id) && endedByRevival(effect, v.seat_id)))
    .map(({ row, effect }) => ({
      phase: row.phase, effect,
      byHand: HAND_CONDITIONS.some(c => c === row.effect) && !row.source_character_id && !row.source_seat_id && !row.step_action_id,
    }));
}
