import { describe, expect, it } from 'vitest';
import { emptyBook, observeTable, type Stroke } from './drawings';

const seats = [{ seatNumber: 1, name: 'Ann', dead: false, ghostVoteUsed: false }];
const stroke: Stroke = { color: '#efe6d2', width: 1.5, points: [[10, 20], [80, 90]] };

describe('private drawing days', () => {
  it('creates no day during Night 1', () => {
    expect(observeTable(emptyBook(), 'N1', seats).days).toEqual({});
  });
  it('archives once at dusk and preserves the last observed public table', () => {
    let book = observeTable(emptyBook(), 'D1', seats);
    book.days.D1.strokes = [stroke];
    const dead = [{ ...seats[0], dead: true, ghostVoteUsed: true }];
    book = observeTable(book, 'D1', dead);
    book = observeTable(book, 'N2', seats);
    const archived = structuredClone(book.days.D1);
    book = observeTable(book, 'N2', seats);
    expect(book.days.D1).toEqual(archived);
    expect(book.days.D1.seats).toEqual(dead);
    expect(book.days.D1.archived).toBe(true);
  });
  it('copies strokes without linking history to the new day', () => {
    let book = observeTable(emptyBook(), 'D1', seats);
    book.days.D1.strokes = [structuredClone(stroke)];
    book = observeTable(book, 'D2', [{ ...seats[0], name: 'Changed' }]);
    book.days.D2.strokes[0].points[0][0] = 99;
    expect(book.days.D1.strokes[0].points[0][0]).toBe(10);
    expect(book.days.D1.seats[0].name).toBe('Ann');
    expect(book.days.D2.seats[0].name).toBe('Changed');
  });
  it('archives a missed dusk without inventing unseen days', () => {
    let book = observeTable(emptyBook(), 'D1', seats);
    book.days.D1.strokes = [stroke];
    book = observeTable(book, 'D4', seats);
    expect(Object.keys(book.days)).toEqual(['D1', 'D4']);
    expect(book.days.D1.archived).toBe(true);
    expect(book.days.D4.strokes).toEqual([stroke]);
  });
  it('does not rewrite archived history on repeated or stale observations', () => {
    let book = observeTable(emptyBook(), 'D1', seats);
    book = observeTable(book, 'N2', seats);
    book = observeTable(book, 'D1', [{ ...seats[0], name: 'Wrong' }]);
    expect(book.days.D1.seats).toEqual(seats);
    expect(book.days.D1.archived).toBe(true);
  });
});
