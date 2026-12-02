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
  | 'BAD_REQUEST';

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
      return 404;
    case 'FORBIDDEN':
      return 403;
    case 'BAD_REQUEST':
    case 'INVALID_NAME':
      return 400;
    default:
      return 409;
  }
}
