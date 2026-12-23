import type { Alignment } from '@/lib/characters';
import { phaseRank } from '@/lib/characters/abilities/effects';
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

export interface TravellerGrant {
  abilityCharacterId?: string;
  gainedTonight?: boolean;
  regainedAbility?: boolean;
  repeatAbility?: boolean;
}

export function grantsAbility(type: string | null): boolean {
  return type === 'apprentice' || type === 'bonecollector' || type === 'barista';
}

/** Read the power a seat can use, independently of the character and alignment it registers as. */
export async function travellerGrants(db: Db, gameId: string, phase: string): Promise<Map<string, TravellerGrant>> {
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
  const grants = new Map<string, TravellerGrant>();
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
