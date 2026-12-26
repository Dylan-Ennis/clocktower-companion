import { AppError, httpStatus } from '@/server/errors';
import type { InfoDraft, RavenPreset } from '@/lib/rules/info';
import { MAX_PLAYERS } from '@/lib/rules/setup';
import type { SetupDraft } from '@/lib/rules/validateSetup';
import type { TimerAction } from '@/server/timer';

const THIRTY_DAYS = 60 * 60 * 24 * 30;

/** JSON response that browsers and proxies must never cache. */
export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('cache-control', 'no-store');
  headers.set('content-type', 'application/json');
  return new Response(JSON.stringify(data), { ...init, headers });
}

/** Runs a route body; expected errors become their status, anything else a bare 500. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AppError) {
      return json({ error: err.code, message: err.message, details: err.details }, { status: httpStatus(err.code) });
    }
    console.error('[api] unexpected error', err);
    return json({ error: 'INTERNAL' }, { status: 500 });
  }
}

export async function readJson<T>(req: Request, parse: (value: unknown) => T): Promise<T> {
  let value: unknown;
  try {
    value = await req.json();
  } catch {
    throw new AppError('BAD_REQUEST', 'Expected a JSON body');
  }
  try {
    return parse(value);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('BAD_REQUEST', err instanceof Error ? err.message : 'Invalid request');
  }
}

export const cookieNames = {
  seat: (gameId: string) => `cc_seat_${gameId}`,
  st: (gameId: string) => `cc_st_${gameId}`,
  admin: (groupId: string) => `cc_admin_${groupId}`,
};

export function setAuthCookie(res: Response, name: string, value: string): Response {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.headers.append('set-cookie', `${name}=${value}; Path=/; Max-Age=${THIRTY_DAYS}; HttpOnly; SameSite=Lax${secure}`);
  return res;
}

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get('cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

// ---------------------------------------------------------------- tiny body validators

type Obj = Record<string, unknown>;

export function obj(v: unknown): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new AppError('BAD_REQUEST', 'Expected an object');
  return v as Obj;
}
export function str(o: Obj, key: string, max = 200): string {
  const v = o[key];
  if (typeof v !== 'string' || v.length > max) throw new AppError('BAD_REQUEST', `${key} must be a string`);
  return v;
}
export function optStr(o: Obj, key: string, max = 200): string | null {
  return o[key] === undefined || o[key] === null ? null : str(o, key, max);
}
export function int(o: Obj, key: string): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new AppError('BAD_REQUEST', `${key} must be a whole number`);
  return v;
}
export function bool(o: Obj, key: string): boolean {
  const v = o[key];
  if (v === undefined) return false;
  if (typeof v !== 'boolean') throw new AppError('BAD_REQUEST', `${key} must be true or false`);
  return v;
}
export function strArray(o: Obj, key: string, maxItems = 30): string[] {
  const v = o[key];
  if (!Array.isArray(v) || v.length > maxItems || v.some(x => typeof x !== 'string' || x.length > 200)) {
    throw new AppError('BAD_REQUEST', `${key} must be a list of strings`);
  }
  return v as string[];
}

export function setupDraft(value: unknown): SetupDraft {
  const o = obj(value);
  return {
    scriptId: str(o, 'scriptId', 40),
    characterIds: strArray(o, 'characterIds', MAX_PLAYERS),
    drunkShownCharacterId: optStr(o, 'drunkShownCharacterId', 40),
    ...(o.lunaticShownCharacterId === undefined ? {} : { lunaticShownCharacterId: optStr(o, 'lunaticShownCharacterId', 40) }),
    bluffs: strArray(o, 'bluffs', 3),
    redHerringSeatNumber: o.redHerringSeatNumber == null ? null : int(o, 'redHerringSeatNumber'),
  };
}

/** true, false or null; the key must be present. */
export function nullableBool(o: Obj, key: string): boolean | null {
  const v = o[key];
  if (v === null) return null;
  if (typeof v !== 'boolean') throw new AppError('BAD_REQUEST', `${key} must be true, false or null`);
  return v;
}
/** One of a fixed list of strings. */
export function oneOf<T extends string>(o: Obj, key: string, values: readonly T[]): T {
  const v = o[key];
  if (typeof v !== 'string' || !values.includes(v as T)) throw new AppError('BAD_REQUEST', `${key} must be one of: ${values.join(', ')}`);
  return v as T;
}
/** The shape of an info draft (the service checks what it means). */
export function infoDraft(v: unknown): InfoDraft {
  const o = obj(v);
  const id = (key: string) => str(o, key, 64);
  switch (o.type) {
    case 'two_players_one_character': {
      const seats = strArray(o, 'playerSeatIds', 2);
      if (seats.length !== 2) throw new AppError('BAD_REQUEST', 'Choose two players');
      return { type: o.type, playerSeatIds: [seats[0], seats[1]], characterId: id('characterId') };
    }
    case 'number':
      return { type: 'number', number: int(o, 'number') };
    case 'character': {
      const seat = optStr(o, 'playerSeatId', 64);
      return { type: 'character', characterId: id('characterId'), ...(seat ? { playerSeatId: seat } : {}) };
    }
    case 'characters':
      return { type: 'characters', characterIds: strArray(o, 'characterIds') };
    case 'players': {
      const characterId = optStr(o, 'characterId', 64);
      return { type: 'players', playerSeatIds: strArray(o, 'playerSeatIds'), ...(characterId ? { characterId } : {}) };
    }
    case 'demon_info': {
      // The Lunatic's fake info names the players and characters to show; the real Demon's has neither.
      const shown = o.minionSeatIds !== undefined || o.bluffIds !== undefined;
      return shown ? { type: 'demon_info', minionSeatIds: strArray(o, 'minionSeatIds'), bluffIds: strArray(o, 'bluffIds') } : { type: 'demon_info' };
    }
    case 'grimoire':
      return o.playerSeatIds !== undefined || o.characterIds !== undefined
        ? { type: 'grimoire', playerSeatIds: strArray(o, 'playerSeatIds'), characterIds: strArray(o, 'characterIds') }
        : { type: 'grimoire' };
    case 'minion_info':
      return { type: o.type };
    default:
      throw new AppError('BAD_REQUEST', 'Unknown kind of info');
  }
}
/** `{ default, bySeat }` for the Ravenkeeper. */
export function ravenPreset(v: unknown): RavenPreset {
  const o = obj(v);
  const bySeat = obj(o.bySeat);
  if (Object.values(bySeat).some(x => typeof x !== 'string' || x.length > 64) || Object.keys(bySeat).length > 30) {
    throw new AppError('BAD_REQUEST', 'bySeat must map seats to characters');
  }
  return { default: str(o, 'default', 64), bySeat: bySeat as Record<string, string> };
}
/** Exactly one of: the vote count, one vote more or fewer (delta ±1), or the yes voters. */
export function votesInput(v: unknown): { count: number } | { delta: number } | { yesSeatIds: string[] } {
  const o = obj(v);
  const given = ['count', 'delta', 'yesSeatIds'].filter(k => o[k] !== undefined);
  if (given.length !== 1) throw new AppError('BAD_REQUEST', 'Send a vote count, a change of one, or the list of yes votes');
  if (given[0] === 'delta') {
    const d = int(o, 'delta');
    if (d !== 1 && d !== -1) throw new AppError('BAD_REQUEST', 'A vote changes by one');
    return { delta: d };
  }
  return given[0] === 'count' ? { count: int(o, 'count') } : { yesSeatIds: strArray(o, 'yesSeatIds', 20) };
}
/** A change to the day timer (the service checks the numbers' range). */
export function timerAction(v: unknown): TimerAction {
  const o = obj(v);
  const action = oneOf(o, 'action', ['start', 'add', 'end', 'clear'] as const);
  if (action === 'start') return { action, minutes: int(o, 'minutes') };
  if (action === 'add') {
    const seconds = int(o, 'seconds');
    if (seconds !== 60 && seconds !== -60) throw new AppError('BAD_REQUEST', 'The timer changes by one minute');
    return { action, seconds };
  }
  return { action };
}
/** `{ playerId }` or `{ newName }`. */
export function playerChoice(v: unknown): { playerId: string } | { newName: string } {
  const o = obj(v);
  if (typeof o.playerId === 'string') return { playerId: o.playerId };
  if (typeof o.newName === 'string') return { newName: o.newName };
  throw new AppError('BAD_REQUEST', 'Pick a name or type a new one');
}
