import { describe, expect, it } from 'vitest';
import { showsWhoSawRole } from './grimoire';

describe('showsWhoSawRole', () => {
  it('shows who has seen their role while roles are being handed out (night 1)', () => {
    expect(showsWhoSawRole('in_progress', 'N1')).toBe(true);
    expect(showsWhoSawRole('in_progress', null)).toBe(true);
  });
  it('hides it once the first day starts, and for the rest of the game', () => {
    expect(showsWhoSawRole('in_progress', 'D1')).toBe(false);
    expect(showsWhoSawRole('in_progress', 'N2')).toBe(false);
    expect(showsWhoSawRole('in_progress', 'D12')).toBe(false);
  });
  it('hides it once the game has ended', () => {
    expect(showsWhoSawRole('ended', 'N1')).toBe(false);
  });
});
