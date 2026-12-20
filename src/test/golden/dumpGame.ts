// A dump of one finished game as plain data: the same game always gives the same dump.
// Player ids become P<seat number> (ST for the Storyteller), seat ids S<seat number>, and
// nomination ids a label. Ids, timestamps, secrets and the room code are left out.
import type { Db } from '@/server/db';

/**
 * The columns each table had when this snapshot was taken, minus ids, timestamps (*_at), secrets
 * and the room code. A column added later is not in this list, so it cannot change a snapshot.
 */
export const GOLDEN_COLUMNS: Record<string, string[]> = {
  games: ['storyteller_player_id', 'script_id', 'player_count', 'traveller_count', 'townsfolk_count', 'outsider_count', 'minion_count', 'demon_count', 'info_view_mode', 'logging_level', 'current_phase', 'status', 'winning_team', 'win_reason', 'final_day', 'final_alive_count', 'is_practice', 'notes', 'play_mode'],
  game_setup: ['demon_bluff_1', 'demon_bluff_2', 'demon_bluff_3', 'red_herring_player_id', 'drunk_shown_character_id', 'baron_in_play', 'setup_notes'],
  seats: ['player_id', 'seat_number', 'starting_character_id', 'starting_alignment', 'current_character_id', 'current_alignment', 'drunk_shown_character_id', 'final_character_id', 'final_alignment', 'is_traveller', 'is_alive', 'died_in_phase', 'death_cause', 'survived', 'ghost_vote_used', 'experience_note'],
  phases: ['phase', 'alive_count_at_start'],
  night_prompts: ['phase', 'seat_id', 'kind', 'character_id', 'acting_character_id', 'alive_at_dusk', 'title', 'header', 'choose_count', 'allow_self', 'record_as', 'st_poisoned', 'preset'],
  night_actions: ['phase', 'player_id', 'character_id_used', 'target_1_id', 'target_2_id', 'was_poisoned', 'was_drunk', 'ability_worked', 'outcome'],
  status_effects: ['phase', 'player_id', 'effect', 'source_player_id'],
  info_given: ['phase', 'player_id', 'info_type', 'shown_player_1_id', 'shown_player_2_id', 'shown_character_id', 'shown_number', 'info_text', 'info_is_true', 'registered_as_note'],
  role_changes: ['phase', 'player_id', 'from_character_id', 'to_character_id', 'from_alignment', 'to_alignment', 'cause'],
  deaths: ['phase', 'player_id', 'cause', 'caused_by_player_id'],
  nominations: ['phase', 'nominator_id', 'nominee_id', 'vote_count', 'alive_count', 'threshold_needed', 'on_the_block', 'executed', 'voting_order'],
  votes: ['nomination_id', 'voter_id', 'voted_yes', 'was_ghost_vote'],
  day_abilities: ['phase', 'player_id', 'character_id', 'target_id', 'result'],
  suspicion_picks: ['phase', 'player_id', 'suspected_player_id'],
  events: ['phase', 'actor', 'type', 'payload'],
};

type Row = Record<string, unknown>;

/** N1 < D1 < N2 < D2 …; no phase sorts first. */
function phaseRank(phase: unknown): number {
  if (typeof phase !== 'string') return 0;
  const n = Number(phase.slice(1));
  return phase[0] === 'N' ? 2 * n - 1 : 2 * n;
}

/** The first P<n> or S<n> among a row's plain values, so rows sort by seat. */
function seatRank(row: Row): number {
  for (const v of Object.values(row)) {
    const m = typeof v === 'string' ? /^[PS](\d+)$/.exec(v) : null;
    if (m) return Number(m[1]);
  }
  return 0;
}

export async function dumpGame(db: Db, gameId: string): Promise<Record<string, unknown[]>> {
  const names = new Map<string, string>();
  const { rows: seats } = await db.query<{ id: string; player_id: string; seat_number: number }>(
    'select id, player_id, seat_number from seats where game_id = $1', [gameId]);
  for (const s of seats) {
    names.set(s.id, `S${s.seat_number}`);
    names.set(s.player_id, `P${s.seat_number}`);
  }
  const { rows: [game] } = await db.query<{ storyteller_player_id: string }>(
    'select storyteller_player_id from games where id = $1', [gameId]);
  names.set(game.storyteller_player_id, 'ST');
  const { rows: noms } = await db.query<{ id: string; phase: string; nominator_id: string; nominee_id: string }>(
    'select id, phase, nominator_id, nominee_id from nominations where game_id = $1', [gameId]);
  for (const n of noms) names.set(n.id, `NOM ${n.phase} ${names.get(n.nominator_id)}>${names.get(n.nominee_id)}`);
  const { rows: prompts } = await db.query<{ id: string; phase: string; seat_id: string; kind: string }>(
    'select id, phase, seat_id, kind from night_prompts where game_id = $1', [gameId]);
  for (const p of prompts) names.set(p.id, `PROMPT ${p.phase} ${names.get(p.seat_id)} ${p.kind}`);
  // An execution event refers to any effects and survival record it wrote.
  const { rows: effects } = await db.query<{ id: string; phase: string; player_id: string; effect: string; source_character_id: string | null }>(
    'select id, phase, player_id, effect, source_character_id from status_effects where game_id = $1', [gameId]);
  for (const e of effects) names.set(e.id, `EFFECT ${e.phase} ${names.get(e.player_id)} ${e.effect} (${e.source_character_id ?? 'ST'})`);
  const { rows: abilities } = await db.query<{ id: string; phase: string; player_id: string; character_id: string; result: string }>(
    'select id, phase, player_id, character_id, result from day_abilities where game_id = $1', [gameId]);
  for (const a of abilities) names.set(a.id, `ABILITY ${a.phase} ${names.get(a.player_id)} ${a.character_id} ${a.result}`);

  // Replaces ids in values and object keys, and sorts object keys so the order is stable.
  const clean = (v: unknown): unknown => {
    if (typeof v === 'string') {
      // Ids on their own, or inside a longer text such as an actor of 'seat:<id>'.
      return names.get(v) ?? v.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, id => names.get(id) ?? id);
    }
    if (v instanceof Date) throw new Error('A timestamp reached the dump');
    if (Array.isArray(v)) return v.map(clean);
    if (v && typeof v === 'object') {
      const out: Row = {};
      for (const k of Object.keys(v).map(k => [names.get(k) ?? k, k]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
        out[k[0]] = clean((v as Row)[k[1]]);
      }
      return out;
    }
    return v;
  };

  const result: Record<string, unknown[]> = {};
  for (const [table, columns] of Object.entries(GOLDEN_COLUMNS)) {
    const list = columns.map(c => `t.${c}`).join(', ');
    const from =
      table === 'games' ? 'games t where t.id = $1'
      : table === 'votes' ? 'votes t join nominations n on n.id = t.nomination_id where n.game_id = $1'
      : `${table} t where t.game_id = $1`;
    const { rows } = await db.query<Row>(`select ${list} from ${from}`, [gameId]);
    const cleaned = rows.map(r => Object.fromEntries(columns.map(c => [c, clean(r[c])])));
    result[table] = cleaned
      .map(r => ({ r, key: JSON.stringify(r) }))
      .sort((a, b) => phaseRank(a.r.phase) - phaseRank(b.r.phase) || seatRank(a.r) - seatRank(b.r) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map(x => x.r);
  }
  return result;
}
