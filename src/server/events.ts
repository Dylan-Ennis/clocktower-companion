import type { Db } from '@/server/db';

export type EventActor = 'st' | 'system' | `seat:${string}`;

/** Append one row to the game's event log. Call with the same transaction as the change it records. */
export async function logEvent(
  tx: Db,
  e: { gameId: string; phase: string | null; actor: EventActor; type: string; payload?: unknown },
): Promise<void> {
  await tx.query('insert into events (game_id, phase, actor, type, payload) values ($1, $2, $3, $4, $5)', [
    e.gameId,
    e.phase,
    e.actor,
    e.type,
    JSON.stringify(e.payload ?? {}),
  ]);
}
