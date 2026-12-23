import { AppError } from '@/server/errors';
import { bool, obj, oneOf, optStr, str } from '@/server/http';
import type { TravellerAction } from '@/server/travellerAbilities';

export function travellerActionInput(value: unknown): TravellerAction {
  const o = obj(value);
  const kind = oneOf(o, 'kind', [
    'apprentice', 'barista', 'beggar', 'bonecollector', 'bureaucrat', 'deviant', 'gunslinger', 'harlot',
    'harlot_consent', 'harlot_resolve', 'judge', 'matron', 'thief',
  ] as const);
  const seatId = str(o, 'seatId', 64);
  switch (kind) {
    case 'apprentice': return { kind, seatId, characterId: str(o, 'characterId', 64) };
    case 'barista': return { kind, seatId, targetSeatId: str(o, 'targetSeatId', 64), mode: oneOf(o, 'mode', ['sober', 'repeat']) };
    case 'bonecollector': return { kind, seatId, targetSeatId: optStr(o, 'targetSeatId', 64) };
    case 'deviant': return { kind, seatId, funny: bool(o, 'funny') };
    case 'harlot_consent': return { kind, seatId, accepts: bool(o, 'accepts') };
    case 'harlot_resolve': return { kind, seatId, dies: bool(o, 'dies'), shownCharacterId: optStr(o, 'shownCharacterId', 64) ?? undefined };
    case 'judge': {
      const execution = o.execution === undefined ? undefined : obj(o.execution);
      return { kind, seatId, nominationId: str(o, 'nominationId', 64), passes: bool(o, 'passes'), ...(execution ? { execution: {
        scarletWomanTakesOver: bool(execution, 'scarletWomanTakesOver'),
        survives: execution.survives === undefined ? undefined : bool(execution, 'survives'),
        substituteSeatId: optStr(execution, 'substituteSeatId', 64) ?? undefined,
      } } : {}) };
    }
    case 'matron': {
      if (!Array.isArray(o.pairs) || o.pairs.length < 1 || o.pairs.length > 3) throw new AppError('BAD_REQUEST', 'Choose one to three pairs');
      const pairs = o.pairs.map((pair): [string, string] => {
        if (!Array.isArray(pair) || pair.length !== 2 || pair.some(s => typeof s !== 'string' || s.length > 64)) {
          throw new AppError('BAD_REQUEST', 'Each swap needs two players');
        }
        return [pair[0], pair[1]];
      });
      return { kind, seatId, pairs };
    }
    default: return { kind, seatId, targetSeatId: str(o, 'targetSeatId', 64),
      ...(kind === 'gunslinger' ? { confirmedHand: bool(o, 'confirmedHand') } : {}) };
  }
}
