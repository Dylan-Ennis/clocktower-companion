import { clockOffset, formatLeft, msLeft, steadyOffset } from '@/lib/client/countdown';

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

describe('steadyOffset', () => {
  // Each answer measures the gap a little short, by however long it took to arrive.
  it('takes the first measurement as it is', () => {
    expect(steadyOffset(null, -1_200)).toBe(-1_200);
  });
  it('keeps the best measurement, so a slow answer never makes the timer jump back', () => {
    expect(steadyOffset(5_000, 3_000)).toBe(5_000); // this answer took 2 s longer: ignore it
    expect(steadyOffset(5_000, 5_400)).toBe(5_400); // a quicker answer is nearer the truth
    expect(steadyOffset(-800, -2_000)).toBe(-800);
  });
  it("starts again when the device's clock has plainly been changed", () => {
    expect(steadyOffset(5_000, -3_595_000)).toBe(-3_595_000); // the clock went forward an hour
    expect(steadyOffset(5_000, 3_605_000)).toBe(3_605_000); // or back an hour
  });
});
