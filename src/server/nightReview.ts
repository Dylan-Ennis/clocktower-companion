/**
 * What the Storyteller has read tonight ("I understand"). A row is known by a key made from
 * everything it says, so a new choice or a late poisoning makes a new key and must be read again.
 * Kept in the event log: one `night_read` event for each tap.
 */
import { createHash } from 'node:crypto';
import type { Db } from '@/server/db';
import { logEvent } from '@/server/events';
import type { NightRow, NightRowCharacter } from '@/server/nightSt';

export interface Review {
  key: string;
  done: boolean;
  /** Done because the Storyteller confirmed or recorded what happens. */
  confirmed?: true;
  /** Reading is not enough: the step must be confirmed (the good twin's pick, a result that went out of date). */
  mustConfirm?: true;
}

/** Whether nothing is left to read in this row. */
export const isRead = (row: NightRow): boolean => row.kind !== 'character' || !row.review || row.review.done;

/** Not in the key: the Storyteller's own answer, which they know because they typed it. */
export function reviewKey(row: NightRowCharacter): string {
  const { info, kill, step } = row;
  return createHash('sha256').update(JSON.stringify([
    row.seatId, row.actingAs, !!row.repeat, !!row.afterSwap, row.submission, row.worked, row.affected, row.happens,
    info && [info.trueText, info.registers, info.outdated], kill?.suggestion, step?.prefill,
  ])).digest('hex').slice(0, 24);
}

export async function readKeys(db: Db, gameId: string, phase: string): Promise<Set<string>> {
  const { rows } = await db.query<{ key: string }>(
    `select payload->>'key' as key from events where game_id = $1 and phase = $2 and type = 'night_read'`, [gameId, phase]);
  return new Set(rows.map(r => r.key));
}

export async function saveRead(tx: Db, r: { gameId: string; phase: string; seatId: string; key: string }): Promise<void> {
  await logEvent(tx, { gameId: r.gameId, phase: r.phase, actor: 'st', type: 'night_read', payload: { seatId: r.seatId, key: r.key } });
}
