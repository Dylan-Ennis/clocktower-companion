import { VOTE_TURN_MS, voteClock, voteOrder } from '@/lib/rules/voteClock';

const seats = (n: number, ineligible: number[] = []) =>
  Array.from({ length: n }, (_, i) => ({ seatId: `s${i + 1}`, seatNumber: i + 1, eligible: !ineligible.includes(i + 1) }));

describe('voteOrder', () => {
  it('starts after the nominee, goes clockwise, and the nominee votes last', () => {
    expect(voteOrder(seats(5), 's3')).toEqual(['s4', 's5', 's1', 's2', 's3']);
  });
  it('skips players who cannot vote', () => {
    expect(voteOrder(seats(5, [5, 2]), 's3')).toEqual(['s4', 's1', 's3']);
  });
  it('works whatever order the seats come in', () => {
    expect(voteOrder([...seats(4)].reverse(), 's4')).toEqual(['s1', 's2', 's3', 's4']);
  });
});

describe('voteClock', () => {
  const order = ['a', 'b', 'c'];
  const T = VOTE_TURN_MS;

  it('the first voter is up as soon as the vote starts', () => {
    expect(voteClock(order, 1000, [], 1000)).toEqual({ done: false, currentSeatId: 'a', turnEndsAt: 1000 + T, settled: [] });
  });

  it('a tap ends the turn at once and the next voter is up from then', () => {
    const c = voteClock(order, 0, [{ seatId: 'a', yes: true, at: 2000 }], 2500);
    expect(c.settled).toEqual([{ seatId: 'a', yes: true, at: 2000 }]);
    expect(c).toMatchObject({ currentSeatId: 'b', turnEndsAt: 2000 + T, done: false });
  });

  it('no tap in 10 seconds counts as no, and the next turn starts then', () => {
    const c = voteClock(order, 0, [], T + 1);
    expect(c.settled).toEqual([{ seatId: 'a', yes: false, at: null }]);
    expect(c).toMatchObject({ currentSeatId: 'b', turnEndsAt: 2 * T });
  });

  it('is done once everyone has voted or run out of time', () => {
    const taps = [{ seatId: 'a', yes: true, at: 100 }, { seatId: 'c', yes: true, at: 100 + T + 50 }];
    const c = voteClock(order, 0, taps, 100 + T + 50);
    expect(c).toEqual({
      done: true, currentSeatId: null, turnEndsAt: null,
      settled: [{ seatId: 'a', yes: true, at: 100 }, { seatId: 'b', yes: false, at: null }, { seatId: 'c', yes: true, at: 100 + T + 50 }],
    });
  });

  it('ignores a tap that came after that voter\'s turn had ended', () => {
    const c = voteClock(order, 0, [{ seatId: 'a', yes: true, at: T + 5 }], T + 10);
    expect(c.settled).toEqual([{ seatId: 'a', yes: false, at: null }]);
  });

  it('a vote with nobody to vote is done at once', () => {
    expect(voteClock([], 0, [], 0)).toEqual({ done: true, currentSeatId: null, turnEndsAt: null, settled: [] });
  });
});
