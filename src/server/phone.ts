import type { Db } from '@/server/db';
import { getCharacter, getScript, TRAVELLER_ID, type Team } from '@/lib/characters';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import type { SeatRow } from '@/server/games';
import { hasOpenPrompt } from '@/server/nightPhone';
import { PUBLIC_LIFE_SQL, publiclyAlive, tableView, type PublicLifeRow, type TableView } from '@/server/table';
import { travellerPhoneAction, type TravellerPhoneAction } from '@/server/travellerAbilityView';

/**
 * Everything a player's phone may know, right now. It never carries role or info content:
 * that only travels through revealNext(), once.
 */
/** Whether this player is dead, as far as the table knows right now. */
export type Life = { dead: boolean; ghostVoteUsed: boolean };

/**
 * What every in-game screen carries. `table` is the public table, the same on every phone (the
 * one a TV shows); `seatNumber` is this phone's own seat, so its notes can skip it.
 */
type InGame = {
  displayName: string; life: Life; phase: string | null; table: TableView; seatNumber: number;
  /** The player's own choice last night, until they vote. Never part of the public table. */
  masterSeatNumber?: number;
  storyteller?: { latestMessageId: string | null };
  travellerAction?: TravellerPhoneAction;
};

export type PhoneView =
  | { screen: 'lobby'; displayName: string; seatNumber: number }
  | ({ screen: 'reveal_ready' | 'prompt_ready' | 'waiting' } & InGame)
  | {
      screen: 'ended'; displayName: string; winningTeam: 'good' | 'evil';
      /** Set once the Storyteller has made the next game with the same code. */
      nextRoomCode: string | null;
    };

export type RevealCard =
  | {
      kind: 'role' | 'role_reminder'; characterName: string; team: Team; abilityText: string;
      /** Games of 7 or more: who the rest of the evil team is (and the Demon's bluffs). */
      teamInfo?: string;
    }
  | { kind: 'info' | 'nothing'; text: string; grimoire?: true };

export async function phoneView(db: Db, seat: SeatRow): Promise<PhoneView> {
  const { rows: [game] } = await db.query<{ status: string; script_id: string; current_phase: string | null; winning_team: 'good' | 'evil' | null }>(
    'select status, script_id, current_phase, winning_team from games where id = $1', [seat.gameId]);
  if (game.status === 'lobby' || game.status === 'setup') {
    return { screen: 'lobby', displayName: seat.displayName, seatNumber: seat.seatNumber };
  }
  if (game.status === 'ended') {
    const { rows: [next] } = await db.query<{ room_code: string }>(
      `select n.room_code from games g join games n on n.group_id = g.group_id and n.room_code = g.room_code
       where g.id = $1 and n.status in ('lobby', 'setup') limit 1`, [seat.gameId]);
    return { screen: 'ended', displayName: seat.displayName, winningTeam: game.winning_team ?? 'good', nextRoomCode: next?.room_code ?? null };
  }
  const life = await lifeOf(db, seat, game.current_phase);
  // The phase is public (everyone at the table knows it), so every phone shows it the same way.
  const phase = game.current_phase;
  const { rows } = await db.query(
    `select 1 from info_given
     where game_id = $1 and player_id = $2 and released_at is not null and viewed_at is null limit 1`,
    [seat.gameId, seat.playerId],
  );
  const inGame: InGame = { displayName: seat.displayName, life, phase, table: await tableView(db, seat.gameId), seatNumber: seat.seatNumber };
  const vote = inGame.table.online?.vote;
  if (!life.dead && phase?.startsWith('D') && vote?.order.includes(seat.seatNumber)
      && !vote.settled.some(v => v.seatNumber === seat.seatNumber)) {
    // Read the choice the phone made. Checking whether the ability worked would give away poison.
    const { rows: [choice] } = await db.query<{ character_id_used: string; seat_number: number }>(
      `select a.character_id_used, s.seat_number from night_actions a
       join seats s on s.game_id = a.game_id and s.player_id = a.target_1_id
       where a.game_id = $1 and a.player_id = $2 and a.phase = $3`, [seat.gameId, seat.playerId, `N${phase.slice(1)}`]);
    if (choice && moduleOrNull(choice.character_id_used)?.autoEffect?.effect === 'master') {
      inGame.masterSeatNumber = choice.seat_number;
    }
  }
  const travellerAction = await travellerPhoneAction(db, seat, inGame.table, life.dead, life.ghostVoteUsed);
  if (travellerAction) inGame.travellerAction = travellerAction;
  if (getScript(game.script_id).storytellerRulings) {
    const { rows: [message] } = await db.query<{ id: string }>(
      `select id::text from events where game_id = $1 and type = 'storyteller_message' and actor = 'st'
       and payload->>'seatId' = $2 order by events.id desc limit 1`, [seat.gameId, seat.id]);
    inGame.storyteller = { latestMessageId: message?.id ?? null };
  }
  if (rows.length) return { screen: 'reveal_ready', ...inGame };
  // A prompt waits behind the same "Tap to reveal" card, so an unattended phone never shows it.
  if (await hasOpenPrompt(db, seat)) return { screen: 'prompt_ready', ...inGame };
  return { screen: 'waiting', ...inGame };
}

/**
 * By day, death is public at once. At night the phone goes by who was alive at dusk, so a kill
 * confirmed during the night never shows before dawn.
 */
async function lifeOf(db: Db, seat: SeatRow, phase: string | null): Promise<Life> {
  const { rows: [s] } = await db.query<PublicLifeRow & { ghost_vote_used: boolean }>(
    `select s.ghost_vote_used, ${PUBLIC_LIFE_SQL}
     from seats s where s.id = $1`,
    [seat.id, phase ?? '']);
  const alive = publiclyAlive(phase, s);
  return { dead: !alive, ghostVoteUsed: s.ghost_vote_used };
}

/**
 * Returns the oldest released, unseen card for this seat and marks it seen in the same statement.
 * Everything released to the player at the same moment (a dawn) is one card, so every phone
 * taps exactly once at dawn: the Spy's Minion info and grimoire arrive together.
 */
export async function revealNext(db: Db, seat: SeatRow): Promise<RevealCard | null> {
  const { rows } = await db.query<{ info_type: string; shown_character_id: string | null; info_text: string | null; sent_at: string }>(
    `update info_given set viewed_at = now()
     where id in (
       select id from info_given
       where game_id = $1 and player_id = $2 and viewed_at is null
         and released_at = (
           select released_at from info_given
           where game_id = $1 and player_id = $2 and released_at is not null and viewed_at is null
           order by released_at, sent_at, id
           limit 1
         )
       for update skip locked
     ) and viewed_at is null
       and exists (select 1 from seats where id = $3 and traveller_departed_at is null)
     returning info_type, shown_character_id, info_text, sent_at::text as sent_at`,
    [seat.gameId, seat.playerId, seat.id],
  );
  if (!rows.length) return null;
  const role = rows.find(r => (r.info_type === 'role' || r.info_type === 'role_reminder')
    && r.shown_character_id && (!r.info_text || r.shown_character_id === TRAVELLER_ID));
  if (role) {
    const c = getCharacter(role.shown_character_id!);
    if (c.id === TRAVELLER_ID) {
      const { rows: [seatDetails] } = await db.query<{ traveller_role: string | null; traveller_ability: string | null }>(
        'select traveller_role, traveller_ability from seats where id = $1', [seat.id],
      );
      return {
        kind: role.info_type as 'role' | 'role_reminder', characterName: seatDetails?.traveller_role ?? c.name,
        team: c.team, abilityText: seatDetails?.traveller_ability ?? c.abilityText,
        ...(role.info_text ? { teamInfo: role.info_text } : {}),
      };
    }
    // The Demon also learns who holds a character it is told about (the Lunatic): after the Demon info itself.
    const teamText = (types: string[]) => rows.filter(r => types.includes(r.info_type) && r.info_text).map(r => r.info_text);
    let team = [...teamText(['minion_info', 'demon_info']), ...teamText(['players'])];
    // A reminder repeats what they learned at the start, while they are still that character.
    if (role.info_type === 'role_reminder' && !team.length) team = await startTeamInfo(db, seat, role.shown_character_id!);
    return {
      kind: role.info_type as 'role' | 'role_reminder', characterName: c.name,
      team: c.team, abilityText: c.abilityText,
      ...(team.length ? { teamInfo: team.join('\n\n') } : {}),
    };
  }
  const said = rows.filter(r => r.info_type !== 'nothing' && r.info_text).sort((a, b) => a.sent_at.localeCompare(b.sent_at));
  if (!said.length) return { kind: 'nothing', text: rows[0].info_text ?? 'Nothing new for you tonight.' };
  return {
    kind: 'info', text: said.map(r => r.info_text).join('\n\n'),
    ...(said.some(r => r.info_type === 'grimoire') && { grimoire: true }),
  };
}

/**
 * The Minion/Demon info this player was shown with their role at the start, if the role they were
 * shown then is the one being reminded of now (a Minion who has since become the Imp gets none).
 */
async function startTeamInfo(db: Db, seat: SeatRow, characterId: string): Promise<string[]> {
  const { rows } = await db.query<{ info_text: string }>(
    `select t.info_text from info_given t
     where t.game_id = $1 and t.player_id = $2 and t.phase = 'N1'
       and t.info_type in ('minion_info', 'demon_info', 'players') and t.info_text is not null
       and t.released_at is not null and t.step_action_id is null
       and exists (select 1 from info_given r where r.game_id = $1 and r.player_id = $2
                     and r.info_type = 'role' and r.shown_character_id = $3)
       and not exists (select 1 from role_changes rc where rc.game_id = $1 and rc.player_id = $2
                         and (rc.from_character_id is distinct from rc.to_character_id
                           or rc.from_alignment is distinct from rc.to_alignment))
     order by t.info_type = 'players', t.sent_at, t.id`,
    [seat.gameId, seat.playerId, characterId]);
  return rows.map(r => r.info_text);
}
