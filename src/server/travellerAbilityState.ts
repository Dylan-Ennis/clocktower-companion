import type { Alignment } from '@/lib/characters';
import { phaseRank } from '@/lib/characters/abilities/effects';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import type { DeathChoice } from '@/lib/characters/abilities/types';
import type { Db } from '@/server/db';

export interface TravellerSeat {
  seatId: string;
  travellerType?: string | null;
  alive: boolean;
  publiclyAlive: boolean;
  impaired: boolean;
  departedAt: Date | string | null;
  alignment: Alignment;
}

export function activeTraveller<S extends TravellerSeat>(seats: readonly S[], type: string): S | undefined {
  return seats.find(seat => seat.travellerType === type && seat.alive && !seat.impaired && !seat.departedAt);
}

export async function travellerUsed(db: Db, gameId: string, seatId: string, ability: string, phase?: string): Promise<boolean> {
  const { rows: [row] } = await db.query<{ used: boolean }>(
    "select exists (select 1 from traveller_ability_actions where game_id = $1 and seat_id = $2 and ability = $3 and ($4::text is null or phase = $4)) as used",
    [gameId, seatId, ability, phase ?? null]);
  return row.used;
}

export async function saveTravellerUse(db: Db, gameId: string, phase: string, seatId: string, ability: string,
  targetSeatId: string | null = null, detail: object = {},
): Promise<void> {
  await db.query(
    'insert into traveller_ability_actions (game_id, phase, seat_id, ability, target_seat_id, detail) values ($1, $2, $3, $4, $5, $6)',
    [gameId, phase, seatId, ability, targetSeatId, JSON.stringify(detail)]);
}

export async function ballotEffects(db: Db, gameId: string, day: number, seats: readonly (TravellerSeat & { playerId: string })[]) {
  const triple = activeTraveller(seats, 'bureaucrat');
  const negative = activeTraveller(seats, 'thief');
  const beggar = activeTraveller(seats, 'beggar');
  const weights = new Map<string, number>();
  if (triple || negative) {
    const { rows } = await db.query<{ ability: string; target_seat_id: string }>(
      'select ability, target_seat_id from traveller_ability_actions where game_id = $1 and phase = $2 and seat_id = any($3::uuid[])',
      [gameId, "N" + day, [triple?.seatId, negative?.seatId].filter(Boolean)]);
    for (const row of rows) {
      const factor = row.ability === 'bureaucrat' ? 3 : row.ability === 'thief' ? -1 : 1;
      weights.set(row.target_seat_id, factor * (weights.get(row.target_seat_id) ?? 1));
    }
  }
  const tokens = new Map<string, number>();
  if (beggar) {
    const { rows: [row] } = await db.query<{ tokens: number }>(
      "with last_death as (select coalesce(max(created_at), '-infinity'::timestamptz) as at from deaths where game_id = $1 and player_id = $3)\n"
        + "select ((select count(*) from traveller_ability_actions, last_death where game_id = $1 and seat_id = $2 and ability = 'beggar' and created_at > at)\n"
        + " - (select count(*) from votes v join nominations n on n.id = v.nomination_id cross join last_death\n"
        + "    where n.game_id = $1 and v.voter_id = $3 and v.beggar_spent_at > at))::int as tokens",
      [gameId, beggar.seatId, beggar.playerId]);
    tokens.set(beggar.seatId, row.tokens);
  }
  return { weights, tokens };
}

type BallotSeat = {
  seatId: string; publiclyAlive: boolean; ghostVoteUsed: boolean; departedAt: Date | string | null;
  beggarTokens?: number;
};

export function mayCastBallot(seat: BallotSeat, voudonId: string | undefined, livedWhenVoting = seat.publiclyAlive): boolean {
  if (seat.departedAt) return false;
  if (voudonId && (livedWhenVoting && seat.seatId !== voudonId)) return false;
  if (livedWhenVoting && seat.beggarTokens !== undefined) return seat.beggarTokens > 0;
  return !!voudonId || livedWhenVoting || !seat.ghostVoteUsed;
}

export interface AbilityGrant {
  abilityCharacterId?: string;
  gainedTonight?: boolean;
  regainedAbility?: boolean;
  repeatAbility?: boolean;
  /** The living Demon whose kill lets this dead Minion act. */
  retainedBy?: string;
  deathChoice?: DeathChoice;
}

function grantsAbility(type: string | null): boolean {
  return type === 'apprentice' || type === 'bonecollector' || type === 'barista';
}

/** Read the power a seat can use, independently of the character and alignment it registers as. */
async function travellerGrants(db: Db, gameId: string, phase: string): Promise<Map<string, AbilityGrant>> {
  const { rows } = await db.query<{
    ability: string; phase: string; seat_id: string; target_seat_id: string | null; character_id: string | null;
  }>(
    `select a.ability, a.phase, a.seat_id, a.target_seat_id, a.detail->>'characterId' as character_id
     from traveller_ability_actions a join seats s on s.id = a.seat_id
     where a.game_id = $1 and s.is_alive and s.traveller_departed_at is null
       and a.ability in ('apprentice', 'bonecollector', 'barista_repeat') and a.detail->>'worked' is distinct from 'false'
       and not exists (select 1 from deaths d where d.game_id = a.game_id and d.player_id = s.player_id
                       and d.created_at > a.created_at)
     order by a.created_at`, [gameId]);
  const grants = new Map<string, AbilityGrant>();
  for (const row of rows) {
    if (phaseRank(row.phase) > phaseRank(phase)) continue;
    if (row.ability === 'apprentice' && row.character_id) {
      grants.set(row.seat_id, { ...grants.get(row.seat_id), abilityCharacterId: row.character_id, gainedTonight: row.phase === phase });
    }
    if (row.target_seat_id && row.phase.slice(1) === phase.slice(1)) {
      const flags = row.ability === 'bonecollector' ? { regainedAbility: true } : { repeatAbility: true };
      grants.set(row.target_seat_id, { ...grants.get(row.target_seat_id), ...flags });
    }
  }
  return grants;
}

/** Read ongoing abilities from the actual choices and deaths. A dusk snapshot keeps its original
 * acting character: a new choice made tonight has its own turn, after the original one. */
export async function abilityGrants(db: Db, gameId: string, phase: string,
  seats: { seatId: string; characterId: string | null; travellerType: string | null }[], atDusk = false,
): Promise<Map<string, AbilityGrant>> {
  const grants = seats.some(s => grantsAbility(s.travellerType)) ? await travellerGrants(db, gameId, phase) : new Map<string, AbilityGrant>();
  const circle = seats.flatMap(s => s.characterId ? [{ seatId: s.seatId, characterId: s.characterId }] : []);
  const modules = circle.map(s => moduleOrNull(s.characterId));
  const borrowers = modules.flatMap(m => m?.borrowsAbility ? [m.id] : []);
  if (borrowers.length) {
    const { rows } = await db.query<{ seat_id: string; phase: string; target_character_id: string }>(
      `select s.id as seat_id, coalesce(a.phase, a.repeat_phase, a.after_swap_phase) as phase, a.target_character_id
       from night_actions a join seats s on s.game_id = a.game_id and s.player_id = a.player_id
       where a.game_id = $1 and a.character_id_used = any($2::text[]) and s.current_character_id = a.character_id_used
         and a.ability_worked and a.target_character_id is not null
         and not exists (select 1 from role_changes rc where rc.game_id = a.game_id and rc.player_id = a.player_id
                         and rc.recorded_at > a.submitted_at and rc.from_character_id <> rc.to_character_id)
       order by a.submitted_at`, [gameId, borrowers]);
    for (const row of rows) {
      if (phaseRank(row.phase) > phaseRank(phase) || (atDusk && row.phase === phase)) continue;
      grants.set(row.seat_id, { ...grants.get(row.seat_id), abilityCharacterId: row.target_character_id });
    }
  }
  const killers = modules.flatMap(m => m?.retainsKilledMinions ? [m.id] : []);
  const onDeath = modules.flatMap(m => m?.drunkOnDeath ? [m.id] : []);
  if (killers.length || onDeath.length) await deathGrants(db, gameId, circle, grants, killers, onDeath);
  return grants;
}

/** A saved choice belongs to the particular death, not the seat's next life. For a Minion
 * remember the direction, so the poison moves if a nearer Townsfolk enters play. */
async function deathGrants(db: Db, gameId: string, circle: { seatId: string; characterId: string }[],
  grants: Map<string, AbilityGrant>, killers: string[], onDeath: string[],
): Promise<void> {
  const { rows } = await db.query<{
    seat_id: string; death_id: string; character_id: string; source_id: string | null; source_character_id: string | null;
    choice: { targetSeatId: string | null; direction?: number } | null;
  }>(
    `select s.id as seat_id, d.id as death_id, s.current_character_id as character_id, source.id as source_id, source.current_character_id as source_character_id,
            (select e.payload from events e where e.game_id = d.game_id and e.type = 'death_effect'
              and e.payload->>'deathId' = d.id::text order by e.id desc limit 1) as choice
     from deaths d join seats s on s.game_id = d.game_id and s.player_id = d.player_id
     join characters c on c.id = s.current_character_id
     left join seats source on source.game_id = d.game_id and source.player_id = d.caused_by_player_id
       and source.is_alive and source.current_character_id = d.source_character_id
       and d.cause = 'demon_kill' and d.source_character_id = any($2::text[]) and c.team = 'minion'
     where d.game_id = $1 and not s.is_alive and s.died_in_phase = d.phase
       and (source.id is not null or s.current_character_id = any($3::text[]))`, [gameId, killers, onDeath]);
  for (const row of rows) {
    const neighbors = row.source_character_id && moduleOrNull(row.source_character_id)?.retainsKilledMinions;
    const effect = neighbors ? 'poisoned' : moduleOrNull(row.character_id)?.drunkOnDeath;
    if (!effect) continue;
    const targets = neighbors ? neighbors(circle, row.seat_id) : circle.map(s => s.seatId);
    const targetSeatId = neighbors && row.choice?.direction !== undefined
      ? targets[row.choice.direction] ?? targets[0] ?? null : row.choice?.targetSeatId ?? null;
    grants.set(row.seat_id, {
      ...grants.get(row.seat_id),
      ...(row.source_id ? { regainedAbility: true, retainedBy: row.source_id } : {}),
      deathChoice: { deathId: row.death_id, effect, targets, targetSeatId },
    });
  }
}
