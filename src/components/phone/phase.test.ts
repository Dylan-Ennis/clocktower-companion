import { phaseKind, phaseLabel } from './phase';

describe('phase on the phone', () => {
  it('names the phase', () => {
    expect(phaseLabel('N1')).toBe('Night 1');
    expect(phaseLabel('D3')).toBe('Day 3');
    expect(phaseLabel(null)).toBe('');
  });
  it('picks the background', () => {
    expect(phaseKind('N2')).toBe('night');
    expect(phaseKind('D2')).toBe('day');
    expect(phaseKind(undefined)).toBeNull();
  });
});
