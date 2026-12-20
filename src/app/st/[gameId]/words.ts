/** Names in a sentence: "Ann", "Ann and Bo", "Ann, Bo and Cy". */
export const listed = (names: string[]): string =>
  (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
