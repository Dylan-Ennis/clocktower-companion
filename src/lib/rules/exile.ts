/** How many must support an exile: at least half of everyone at the table, alive or dead. */
export function exileNeeded(playerCount: number): number {
  return Math.ceil(playerCount / 2);
}
