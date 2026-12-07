import { clockOffset, formatLeft, msLeft } from '@/lib/client/countdown';

describe('formatLeft', () => {
  it('shows minutes and seconds, rounding a part second up', () => {
    expect(formatLeft(272_000)).toBe('4:32');
    expect(formatLeft(59_001)).toBe('1:00');
    expect(formatLeft(60_000)).toBe('1:00');
    expect(formatLeft(1)).toBe('0:01');
    expect(formatLeft(9_000)).toBe('0:09');
    expect(formatLeft(3_600_000)).toBe('60:00');
  });
  it("says Time's up at zero and after", () => {
    expect(formatLeft(0)).toBe("Time's up");
    expect(formatLeft(-5_000)).toBe("Time's up");
  });
});

describe('counting down against the server clock (Review Focus 2)', () => {
  it('agrees with the server on a phone whose clock is three hours ahead', () => {
    const serverNow = Date.parse('2026-12-07T20:00:00.000Z');
    const endsAt = '2026-12-07T20:05:00.000Z';
    const clientNow = serverNow + 3 * 3_600_000;
    const offset = clockOffset(new Date(serverNow).toISOString(), clientNow);
    expect(offset).toBe(-3 * 3_600_000);
    expect(msLeft(endsAt, offset, clientNow)).toBe(300_000);
    expect(msLeft(endsAt, offset, clientNow + 10_000)).toBe(290_000);
    expect(formatLeft(msLeft(endsAt, offset, clientNow + 301_000))).toBe("Time's up");
  });
  it('agrees on a phone whose clock is behind', () => {
    const serverNow = Date.parse('2026-12-07T20:00:00.000Z');
    const clientNow = serverNow - 90_000;
    const offset = clockOffset(new Date(serverNow).toISOString(), clientNow);
    expect(msLeft('2026-12-07T20:01:00.000Z', offset, clientNow)).toBe(60_000);
  });
});
