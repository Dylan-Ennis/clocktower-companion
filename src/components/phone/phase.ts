/** "N2" → "Night 2", "D3" → "Day 3". */
export function phaseLabel(phase: string | null | undefined): string {
  if (!phase) return '';
  const n = Number(phase.slice(1));
  if (phase.startsWith('N')) return `Night ${n}`;
  if (phase.startsWith('D')) return `Day ${n}`;
  return '';
}

/** "night", "day" or null, for the page background. */
export function phaseKind(phase: string | null | undefined): 'night' | 'day' | null {
  if (phase?.startsWith('N')) return 'night';
  if (phase?.startsWith('D')) return 'day';
  return null;
}
