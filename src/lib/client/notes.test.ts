import { FREE_MAX, GAMES_KEPT, NOTE_MAX, withNotes, type StoredNotes } from '@/lib/client/notes';

describe('withNotes', () => {
  it('cuts a line and the free box to their limits', () => {
    const all = withNotes({}, 'g1', { seats: { 2: 'x'.repeat(100), 3: 'ok' }, free: 'y'.repeat(3000) }, 1000);
    expect(all.g1.seats[2]).toHaveLength(NOTE_MAX);
    expect(all.g1.seats[3]).toBe('ok');
    expect(all.g1.free).toHaveLength(FREE_MAX);
    expect(all.g1.savedAt).toBe(1000);
    expect(NOTE_MAX).toBe(60);
    expect(FREE_MAX).toBe(2000);
  });
  it('keeps only the newest games', () => {
    let all: StoredNotes = {};
    for (let i = 1; i <= GAMES_KEPT; i++) all = withNotes(all, `g${i}`, { seats: {}, free: `game ${i}` }, i * 10);
    expect(Object.keys(all)).toHaveLength(5);
    all = withNotes(all, 'g6', { seats: {}, free: 'game 6' }, 600);
    expect(Object.keys(all).sort()).toEqual(['g2', 'g3', 'g4', 'g5', 'g6']);
  });
  it('replaces only the game being saved', () => {
    const one = withNotes({}, 'g1', { seats: { 1: 'a' }, free: 'first' }, 10);
    const two = withNotes(one, 'g2', { seats: {}, free: 'second' }, 20);
    const again = withNotes(two, 'g1', { seats: { 1: 'b' }, free: 'changed' }, 30);
    expect(again.g1).toEqual({ seats: { 1: 'b' }, free: 'changed', savedAt: 30 });
    expect(again.g2).toEqual(two.g2);
    expect(one.g1.free).toBe('first');
  });
});
