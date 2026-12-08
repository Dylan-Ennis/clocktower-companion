import { describe, expect, it } from 'vitest';
import { cueFor, type Heard } from '@/lib/sound/cues';

const at = (over: Partial<Heard> = {}): Heard => ({ status: 'in_progress', phase: 'D1', timeUp: null, ...over });

describe('cueFor: which sound the table plays for a change it sees', () => {
  it('plays nothing for the first thing it sees, whatever that is', () => {
    expect(cueFor(null, at({ phase: 'N2' }))).toBeNull();
    expect(cueFor(null, at({ phase: 'D1', timeUp: true }))).toBeNull();
  });

  it('plays the night sound when a day turns to night', () => {
    expect(cueFor(at({ phase: 'D1' }), at({ phase: 'N2' }))).toBe('night');
    expect(cueFor(at({ phase: 'D1', timeUp: true }), at({ phase: 'N2' }))).toBe('night');
  });

  it('plays the night sound for the first night, when the game starts', () => {
    expect(cueFor(at({ status: 'setup', phase: null }), at({ phase: 'N1' }))).toBe('night');
    expect(cueFor(at({ status: 'lobby', phase: null }), at({ phase: 'N1' }))).toBe('night');
  });

  it('plays nothing while the night goes on, or at dawn', () => {
    expect(cueFor(at({ phase: 'N2' }), at({ phase: 'N2' }))).toBeNull();
    expect(cueFor(at({ phase: 'N2' }), at({ phase: 'D2' }))).toBeNull();
  });

  it('rings the town bell when the day timer runs out', () => {
    expect(cueFor(at({ timeUp: false }), at({ timeUp: true }))).toBe('timeUp');
  });

  it('rings once: not again while the time stays up', () => {
    expect(cueFor(at({ timeUp: true }), at({ timeUp: true }))).toBeNull();
  });

  it('rings again after a minute more runs out', () => {
    expect(cueFor(at({ timeUp: true }), at({ timeUp: false }))).toBeNull();
    expect(cueFor(at({ timeUp: false }), at({ timeUp: true }))).toBe('timeUp');
  });

  it('does not ring for a timer that had already run out when it was first seen', () => {
    // Before the first tick the screen does not know yet whether the time is up.
    expect(cueFor(at({ timeUp: null }), at({ timeUp: true }))).toBeNull();
  });

  it('does not ring when a timer starts, is hidden, or the day ends with time left', () => {
    expect(cueFor(at({ timeUp: null }), at({ timeUp: false }))).toBeNull();
    expect(cueFor(at({ timeUp: false }), at({ timeUp: null }))).toBeNull();
    expect(cueFor(at({ timeUp: false }), at({ phase: 'N2', timeUp: null }))).toBe('night');
  });

  it('plays nothing once the game is over or before it starts', () => {
    expect(cueFor(at({ phase: 'D2' }), at({ status: 'ended', phase: 'D2' }))).toBeNull();
    expect(cueFor(at({ timeUp: false }), at({ status: 'ended', timeUp: true }))).toBeNull();
    expect(cueFor(at({ status: 'lobby', phase: null }), at({ status: 'setup', phase: null }))).toBeNull();
  });
});
