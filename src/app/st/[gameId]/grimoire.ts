/**
 * Whether the grimoire shows who has seen their role. It matters only while roles are being handed
 * out (night 1); from the first day on everyone has looked, so it would only be clutter.
 */
export function showsWhoSawRole(status: string, phase: string | null): boolean {
  return status === 'in_progress' && (phase === null || phase === 'N1');
}
