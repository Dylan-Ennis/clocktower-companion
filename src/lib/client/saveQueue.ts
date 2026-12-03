/**
 * Saves that happen by themselves (no Save button). Each change is sent at once; while one is on
 * its way, only the newest later change waits behind it, so the last thing chosen is what the
 * server ends up with. flushSaves() lets a step like Dawn wait until every save has landed.
 */

const inFlight = new Set<Promise<unknown>>();

export interface SaveQueue {
  /** Save this value (a JSON string). */
  want(body: string): void;
  /** The server's copy is gone: the next want() sends even an unchanged value. */
  forget(): void;
}

export function createSaveQueue(send: (body: string) => Promise<unknown>): SaveQueue {
  let busy = false;
  let lastSent: string | null = null;
  let next: string | null = null;

  function pump() {
    if (busy || next === null) return;
    const body = next;
    next = null;
    if (body === lastSent) return;
    busy = true;
    lastSent = body;
    const p = send(body).catch(() => {}).finally(() => {
      inFlight.delete(p);
      busy = false;
      pump();
    });
    inFlight.add(p);
  }

  return {
    want(body) { next = body; pump(); },
    forget() { lastSent = null; },
  };
}

/** Resolves once no save is on its way, including ones queued behind those in flight now. */
export async function flushSaves(): Promise<void> {
  while (inFlight.size) await Promise.all([...inFlight]);
}
