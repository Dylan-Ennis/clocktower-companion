import type { Db } from '@/server/db';
import { getCharacter } from '@/lib/characters';
import type { SeatRow } from '@/server/games';
import { hasOpenPrompt } from '@/server/nightPhone';

/**
 * Everything a player's phone may know, right now. It never carries role or info content:
 * that only travels through revealNext(), once.
 */
export type PhoneView =
  | { screen: 'lobby'; displayName: string; seatNumber: number }
  | { screen: 'reveal_ready'; displayName: string }
  | { screen: 'prompt_ready'; displayName: string }
  | { screen: 'waiting'; displayName: string };

export type RevealCard =
  | { kind: 'role' | 'role_reminder'; characterName: string; team: 'townsfolk' | 'outsider' | 'minion' | 'demon'; abilityText: string }
  | { kind: 'info' | 'nothing'; text: string };

export async function phoneView(db: Db, seat: SeatRow): Promise<PhoneView> {
  const { rows: [game] } = await db.query<{ status: string }>('select status from games where id = $1', [seat.gameId]);
  if (game.status === 'lobby' || game.status === 'setup') {
    return { screen: 'lobby', displayName: seat.displayName, seatNumber: seat.seatNumber };
  }
  const { rows } = await db.query(
    `select 1 from info_given
     where game_id = $1 and player_id = $2 and released_at is not null and viewed_at is null limit 1`,
    [seat.gameId, seat.playerId],
  );
  if (rows.length) return { screen: 'reveal_ready', displayName: seat.displayName };
  // A prompt waits behind the same "Tap to reveal" card, so an unattended phone never shows it.
  if (await hasOpenPrompt(db, seat)) return { screen: 'prompt_ready', displayName: seat.displayName };
  return { screen: 'waiting', displayName: seat.displayName };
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
     returning info_type, shown_character_id, info_text, sent_at::text as sent_at`,
    [seat.gameId, seat.playerId],
  );
  if (!rows.length) return null;
  const role = rows.find(r => (r.info_type === 'role' || r.info_type === 'role_reminder') && !r.info_text && r.shown_character_id);
  if (role) {
    const c = getCharacter(role.shown_character_id!);
    return {
      kind: role.info_type as 'role' | 'role_reminder', characterName: c.name,
      team: c.team as 'townsfolk' | 'outsider' | 'minion' | 'demon', abilityText: c.abilityText,
    };
  }
  const said = rows.filter(r => r.info_type !== 'nothing' && r.info_text).sort((a, b) => a.sent_at.localeCompare(b.sent_at));
  if (!said.length) return { kind: 'nothing', text: rows[0].info_text ?? 'Nothing new for you tonight.' };
  return { kind: 'info', text: said.map(r => r.info_text).join('\n\n') };
}
