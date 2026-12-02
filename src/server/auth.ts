import type { Db } from '@/server/db';
import { AppError } from '@/server/errors';
import { isStorytellerOf, seatFromToken, type SeatRow } from '@/server/games';
import { isGroupAdmin } from '@/server/groups';
import { cookieNames, readCookie } from '@/server/http';

/** The calling phone's seat in this game, from its httpOnly cookie. */
export async function requireSeat(db: Db, req: Request, gameId: string): Promise<SeatRow> {
  const seat = await seatFromToken(db, gameId, readCookie(req, cookieNames.seat(gameId)));
  if (!seat) throw new AppError('FORBIDDEN', 'This phone is not seated in this game');
  return seat;
}

export async function requireStoryteller(db: Db, req: Request, gameId: string): Promise<void> {
  if (!(await isStorytellerOf(db, gameId, readCookie(req, cookieNames.st(gameId))))) {
    throw new AppError('FORBIDDEN', 'Only the Storyteller can do that');
  }
}

export async function requireGroupAdmin(db: Db, req: Request, groupId: string): Promise<void> {
  if (!(await isGroupAdmin(db, groupId, readCookie(req, cookieNames.admin(groupId))))) {
    throw new AppError('FORBIDDEN', 'Enter the group admin code first');
  }
}
