import type { Db } from '@/server/db';
import { getCharacter } from '@/lib/characters';
import { computeStats, type GroupStats } from '@/lib/stats';
import { AppError } from '@/server/errors';
import { ABILITY_OUTCOME_NAMES, abilityOutcomeRows, totalAbilityOutcomes, type AbilityOutcomeNames, type AbilityOutcomeTotals } from '@/server/abilityOutcomes';

export interface StatsView extends GroupStats {
  group: { name: string; groupCode: string };
  includePractice: boolean;
  /** playerId → display name, for everyone in the group. */
  players: Record<string, string>;
  /** Only the characters that appear in these stats. */
  characters: Record<string, { name: string; team: string }>;
  scripts: Record<string, string>;
  /** The script these stats are limited to, or null for all scripts. */
  scriptId: string | null;
  /** Scripts that have ended games (practice counted only if included): what the filter offers. */
  availableScriptIds: string[];
  abilityOutcomes: AbilityOutcomeTotals;
  abilityOutcomeNames: AbilityOutcomeNames;
}

/** Stats for one group, from ended games only, so a game in progress reveals nothing. */
export async function groupStats(db: Db, groupId: string, opts: { includePractice: boolean; scriptId?: string | null }): Promise<StatsView> {
  const { rows: [group] } = await db.query<{ name: string; group_code: string }>(
    'select name, group_code from groups where id = $1', [groupId]);
  if (!group) throw new AppError('NOT_FOUND', 'No group with that code');

  const scriptId = opts.scriptId ?? null;
  const { rows: available } = await db.query<{ script_id: string }>(
    `select distinct script_id from games
     where group_id = $1 and status = 'ended' and winning_team is not null and ($2 or not is_practice) order by script_id`,
    [groupId, opts.includePractice]);

  const { rows: games } = await db.query<{
    id: string; script_id: string; player_count: number; winning_team: 'good' | 'evil'; storyteller_player_id: string | null;
  }>(
    `select id, script_id, player_count, winning_team, storyteller_player_id from games
     where group_id = $1 and status = 'ended' and winning_team is not null and ($2 or not is_practice) and ($3::text is null or script_id = $3)`,
    [groupId, opts.includePractice, scriptId]);
  const { rows: seats } = await db.query<{ game_id: string; player_id: string; starting_character_id: string; final_alignment: 'good' | 'evil' }>(
    `select s.game_id, s.player_id, s.starting_character_id, s.final_alignment from seats s
     where s.game_id = any($1) and s.starting_character_id is not null and s.final_alignment is not null`,
    [games.map(g => g.id)]);
  const abilities = await abilityOutcomeRows(db, games.filter(g => g.script_id === 'trouble-brewing').map(g => g.id));

  const stats = computeStats(
    games.map(g => ({ id: g.id, scriptId: g.script_id, playerCount: g.player_count, winningTeam: g.winning_team, storytellerPlayerId: g.storyteller_player_id })),
    seats.map(s => ({ gameId: s.game_id, playerId: s.player_id, startingCharacterId: s.starting_character_id, finalAlignment: s.final_alignment })),
  );

  const { rows: players } = await db.query<{ id: string; display_name: string }>(
    'select id, display_name from players where group_id = $1', [groupId]);
  const { rows: scripts } = await db.query<{ id: string; name: string }>('select id, name from scripts');

  return {
    ...stats,
    group: { name: group.name, groupCode: group.group_code },
    includePractice: opts.includePractice,
    scriptId,
    availableScriptIds: available.map(a => a.script_id),
    abilityOutcomes: totalAbilityOutcomes(abilities),
    abilityOutcomeNames: ABILITY_OUTCOME_NAMES,
    players: Object.fromEntries(players.map(p => [p.id, p.display_name])),
    characters: Object.fromEntries(stats.byCharacter.map(c => {
      const ch = getCharacter(c.characterId);
      return [c.characterId, { name: ch.name, team: ch.team }];
    })),
    scripts: Object.fromEntries(scripts.map(s => [s.id, s.name])),
  };
}
