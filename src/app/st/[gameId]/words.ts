import type { Condition } from './types';

/** Names in a sentence: "Ann", "Ann and Bo", "Ann, Bo and Cy". */
export const listed = (names: string[]): string =>
  (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

interface Names { nameOf: (seatId: string | null) => string; charName: (characterId: string) => string }

const LABEL: Record<Condition['kind'], string> = { poisoned: 'Poisoned', drunk: 'Made drunk', false_info: 'Info must be false' };
const CAUSE: Record<Condition['kind'], string> = { poisoned: 'poisoned by', drunk: 'made drunk by', false_info: '' };

/** A player's condition in a few words, for the grimoire: "Poisoned · Poisoner". */
export function conditionLabel(c: Condition, seatId: string, { charName }: Pick<Names, 'charName'>): string {
  if (c.bySeatId === seatId) return 'Is drunk';
  return `${LABEL[c.kind]} · ${c.by ? charName(c.by) : 'your call'}`;
}

/** The same, as a sentence that says what it means for what they are told. */
export function conditionSentence(c: Condition, seatId: string, { nameOf, charName }: Names): string {
  const source = c.by ? `the ${charName(c.by)}${c.bySeatId ? ` (${nameOf(c.bySeatId)})` : ''}` : 'you';
  if (c.kind === 'false_info') return `${nameOf(seatId)} must get false info: ${source} is in play.`;
  const is = c.bySeatId === seatId ? `drunk${c.by ? ` (${charName(c.by)})` : ''}` : `${CAUSE[c.kind]} ${source}`;
  return `${nameOf(seatId)} is ${is}. Their ability is not working. Anything you tell them can be true or false.`;
}

/** A sentence from the server with the names in it: players come as `{seatId}`. */
export const withNames = (line: string, nameOf: Names['nameOf']): string => line.replace(/\{([^{}]+)\}/g, (_, id: string) => nameOf(id));
