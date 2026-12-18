export type ErrorCode =
  | 'INVALID_NAME'
  | 'NAME_TAKEN'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'GAME_NOT_IN_LOBBY'
  | 'GAME_FULL'
  | 'ALREADY_SEATED'
  | 'INVALID_SETUP'
  | 'INVALID_STATE'
  | 'BAD_REQUEST'
  | 'INVALID_INPUT'
  | 'PROMPT_CLOSED'
  | 'PROMPT_CHANGED'
  | 'INVALID_TARGETS'
  | 'KILL_LOCKED'
  | 'PLAYER_GONE';

/** An expected failure that is safe to show to the caller. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message?: string,
    public readonly details: string[] = [],
  ) {
    super(message ?? code);
    this.name = 'AppError';
  }
}

export function httpStatus(code: ErrorCode): number {
  switch (code) {
    case 'NOT_FOUND':
    case 'PLAYER_GONE':
      return 404;
    case 'FORBIDDEN':
      return 403;
    case 'BAD_REQUEST':
    case 'INVALID_INPUT':
    case 'INVALID_NAME':
    case 'INVALID_TARGETS':
      return 400;
    default:
      return 409;
  }
}
