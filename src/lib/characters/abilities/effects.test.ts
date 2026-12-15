import { dayOf, effectActiveIn, nightAfter, PERMANENT_EFFECTS, phaseRank } from './effects';

const PHASES = ['N1', 'D1', 'N2', 'D2', 'N3', 'D3', 'N4', 'D4', 'N5', 'D5'];
const activeIn = (e: Parameters<typeof effectActiveIn>[0]) => PHASES.filter(p => effectActiveIn(e, p));

describe('phases', () => {
  it('rank in play order, past night 9 too', () => {
    const shuffled = ['D10', 'N2', 'D1', 'N10', 'N1', 'D9'];
    expect(shuffled.sort((a, b) => phaseRank(a) - phaseRank(b))).toEqual(['N1', 'D1', 'N2', 'D9', 'N10', 'D10']);
  });
  it('dayOf is the day after that night', () => {
    expect(dayOf(3)).toBe('D3');
  });
  it('nightAfter counts nights on from a phase', () => {
    expect(nightAfter('N2', 1)).toBe('N3');
    expect(nightAfter('N9', 2)).toBe('N11');
  });
});

describe('effectActiveIn', () => {
  it('holds from the phase it was made through the phase it ends (a Courtier’s three days)', () => {
    expect(activeIn({ phase: 'N2', effect: 'drunk', endsPhase: 'D4' })).toEqual(['N2', 'D2', 'N3', 'D3', 'N4', 'D4']);
  });
  it('holds across the step from night 9 to night 10', () => {
    const e = { phase: 'N9', effect: 'drunk', endsPhase: 'N10' } as const;
    expect(effectActiveIn(e, 'D9')).toBe(true);
    expect(effectActiveIn(e, 'N10')).toBe(true);
    expect(effectActiveIn(e, 'D10')).toBe(false);
    expect(effectActiveIn(e, 'N1')).toBe(false);
  });
  it('poison with no end lasts its night and the day after (Trouble Brewing)', () => {
    expect(activeIn({ phase: 'N3', effect: 'poisoned', endsPhase: null })).toEqual(['N3', 'D3']);
  });
  it('poison with an end follows that end instead', () => {
    expect(activeIn({ phase: 'N3', effect: 'poisoned', endsPhase: 'N3' })).toEqual(['N3']);
    expect(activeIn({ phase: 'N3', effect: 'poisoned', endsPhase: 'N4' })).toEqual(['N3', 'D3', 'N4']);
  });
  it('any other effect with no end lasts its own phase only', () => {
    expect(activeIn({ phase: 'N3', effect: 'protected', endsPhase: null })).toEqual(['N3']);
    expect(activeIn({ phase: 'N3', effect: 'drunk', endsPhase: null })).toEqual(['N3']);
    expect(activeIn({ phase: 'D3', effect: 'poisoned', endsPhase: null })).toEqual(['D3']);
  });
  it.each([...PERMANENT_EFFECTS])('%s holds forever', effect => {
    expect(activeIn({ phase: 'N1', effect, endsPhase: null })).toEqual(PHASES);
  });
});
