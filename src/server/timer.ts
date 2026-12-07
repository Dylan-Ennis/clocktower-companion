import type { Db } from '@/server/db';
import { requireDay } from '@/server/day';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { lockNightGame, type Rings } from '@/server/night';

/**
 * The day timer. The game stores only the moment it ends; every screen counts down to that moment
 * itself, so it keeps running while the Storyteller's device sleeps. At zero nothing happens: the
 * Storyteller still decides when the day is over.
 */
export type TimerAction =
  | { action: 'start'; minutes: number }
  | { action: 'add'; seconds: 60 | -60 }
  | { action: 'end' }
  | { action: 'clear' };

export async function setDayTimer(db: Db, gameId: string, input: TimerAction): Promise<Rings> {
  if (input.action === 'start' && (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > 60)) {
    throw new AppError('BAD_REQUEST', 'The timer runs for 1 to 60 whole minutes');
  }
  if (input.action === 'add' && input.seconds !== 60 && input.seconds !== -60) {
    throw new AppError('BAD_REQUEST', 'The timer changes by one minute');
  }
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireDay(game);
    if (input.action === 'start') {
      await tx.query(`update games set day_timer_ends_at = now() + $2::int * interval '1 minute' where id = $1`, [gameId, input.minutes]);
    } else if (input.action === 'add') {
      // From a finished timer, a minute more counts from now; and the end never moves into the past.
      const { rows } = await tx.query(
        `update games set day_timer_ends_at = greatest(now(), greatest(day_timer_ends_at, now()) + $2::int * interval '1 second')
         where id = $1 and day_timer_ends_at is not null returning id`, [gameId, input.seconds]);
      if (!rows.length) throw new AppError('INVALID_STATE', 'Start the timer first');
    } else {
      await tx.query(`update games set day_timer_ends_at = ${input.action === 'end' ? 'now()' : 'null'} where id = $1`, [gameId]);
    }
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'timer', payload: input });
    const { rows: seats } = await tx.query<{ channel_key: string }>('select channel_key from seats where game_id = $1 order by seat_number', [gameId]);
    return { ring: [...seats.map(s => s.channel_key), game.st_channel_key, game.table_channel_key] };
  });
}
