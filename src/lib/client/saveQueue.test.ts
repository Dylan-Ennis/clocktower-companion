import { afterEach, describe, expect, it } from 'vitest';
import { createSaveQueue, flushSaves } from './saveQueue';

const open: (() => void)[] = [];
// Saves a test left on their way are finished, so the next test starts with none in flight.
afterEach(async () => { while (open.length) open.shift()!(); await tick(); });

/** A send whose calls finish only when the test says so. */
function controlledSend() {
  const sent: string[] = [];
  const finish: (() => void)[] = [];
  const fail: ((e: Error) => void)[] = [];
  const send = (body: string) => new Promise<void>((resolve, reject) => { sent.push(body); finish.push(resolve); fail.push(reject); open.push(resolve); });
  return { sent, send, finishNext: async () => { finish.shift()!(); fail.shift(); await tick(); }, failNext: async () => { fail.shift()!(new Error('x')); finish.shift(); await tick(); } };
}
const tick = () => new Promise(r => setTimeout(r, 0));

describe('createSaveQueue', () => {
  it('sends a change right away', () => {
    const c = controlledSend();
    createSaveQueue(c.send).want('1');
    expect(c.sent).toEqual(['1']);
  });
  it('sends one at a time, and only the newest of the changes made meanwhile', async () => {
    const c = controlledSend();
    const q = createSaveQueue(c.send);
    q.want('1');
    q.want('2');
    q.want('3');
    expect(c.sent).toEqual(['1']);
    await c.finishNext();
    expect(c.sent).toEqual(['1', '3']);
    await c.finishNext();
    expect(c.sent).toEqual(['1', '3']);
  });
  it('does not resend what was just sent', async () => {
    const c = controlledSend();
    const q = createSaveQueue(c.send);
    q.want('1');
    q.want('1');
    await c.finishNext();
    q.want('1');
    expect(c.sent).toEqual(['1']);
  });
  it('a failed save does not stop the next one', async () => {
    const c = controlledSend();
    const q = createSaveQueue(c.send);
    q.want('1');
    q.want('2');
    await c.failNext();
    expect(c.sent).toEqual(['1', '2']);
  });
  it('forget() lets the same value be sent again (the server answer was deleted)', async () => {
    const c = controlledSend();
    const q = createSaveQueue(c.send);
    q.want('1');
    await c.finishNext();
    q.forget();
    q.want('1');
    expect(c.sent).toEqual(['1', '1']);
  });
});

describe('flushSaves', () => {
  it('waits for the save in flight and the one queued behind it', async () => {
    const c = controlledSend();
    const q = createSaveQueue(c.send);
    q.want('1');
    q.want('2');
    let done = false;
    const flushed = flushSaves().then(() => { done = true; });
    await tick();
    expect(done).toBe(false);
    await c.finishNext();
    expect(done).toBe(false);
    await c.finishNext();
    await flushed;
    expect(done).toBe(true);
  });
  it('resolves at once when nothing is saving, and after a failure too', async () => {
    await flushSaves();
    const c = controlledSend();
    createSaveQueue(c.send).want('1');
    const flushed = flushSaves();
    await c.failNext();
    await flushed;
  });
});
