'use client';

import { useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui';
import { useCountdown } from '@/components/table/useCountdown';
import { api, storage } from '@/lib/client/api';
import { formatLeft } from '@/lib/client/countdown';
import type { StView } from './types';

type Act = (fn: () => Promise<unknown>) => Promise<void>;

/** The Storyteller's last choice of minutes is kept on this device. */
const MINUTES_KEY = 'cc_timer_minutes';
const noopSubscribe = () => () => {};
const inRange = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(60, Math.max(1, Math.round(n))) : 5);

/**
 * The day timer. The Storyteller starts it, adds or cuts a minute, or ends it early; every phone
 * and the table screen show the same time. The server holds the end time, so it keeps running if
 * this device sleeps. It makes no sound here or on a phone; the table screen may ring a bell when it
 * runs out (useTableSounds). `offsetMs` is the gap to the server's clock.
 */
export function DayTimer({ view, act, offsetMs }: { view: StView; act: Act; offsetMs: number }) {
  const stored = useSyncExternalStore(noopSubscribe, () => storage.get<number>(MINUTES_KEY), () => null);
  const [picked, setPicked] = useState<number | null>(null);
  const minutes = inRange(picked ?? stored);
  const pick = (n: number) => {
    const next = inRange(n);
    setPicked(next);
    storage.set(MINUTES_KEY, next);
  };

  const timer = view.game.timer;
  const left = useCountdown(timer?.endsAt, offsetMs);
  const done = left === formatLeft(0);
  const post = (body: unknown) => act(() => api(`/api/games/${view.game.id}/st/timer`, { method: 'POST', body }));

  return (
    <div className="mt-3 rounded-lg border border-gold/25 bg-ink/40 p-3">
      <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">Day timer</p>
      {!timer ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button variant="ghost" block={false} className="font-body" aria-label="One minute less" disabled={minutes <= 1} onClick={() => pick(minutes - 1)}>−</Button>
          <span className="min-w-20 text-center text-xl">{minutes} min</span>
          <Button variant="ghost" block={false} className="font-body" aria-label="One minute more" disabled={minutes >= 60} onClick={() => pick(minutes + 1)}>+</Button>
          <Button block={false} onClick={() => post({ action: 'start', minutes })}>Start</Button>
        </div>
      ) : done ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <span className="text-2xl font-bold">{left}</span>
          <Button block={false} onClick={() => post({ action: 'start', minutes })}>Start again</Button>
          <Button variant="ghost" block={false} onClick={() => post({ action: 'clear' })}>Hide</Button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <span className="min-w-20 text-4xl font-bold tabular-nums">{left ?? '…'}</span>
          <Button variant="ghost" block={false} className="font-body" onClick={() => post({ action: 'add', seconds: -60 })}>−1 min</Button>
          <Button variant="ghost" block={false} className="font-body" onClick={() => post({ action: 'add', seconds: 60 })}>+1 min</Button>
          <Button variant="ghost" block={false} onClick={() => post({ action: 'end' })}>End now</Button>
        </div>
      )}
      <p className="mt-2 text-sm text-mist">Everyone sees it: on each phone and on the table screen.</p>
    </div>
  );
}
