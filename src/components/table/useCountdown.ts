'use client';

import { useEffect, useState } from 'react';
import { formatLeft, msLeft } from '@/lib/client/countdown';

/**
 * The day timer as text ("4:32", then "Time's up"), or null when no timer is set. `offsetMs` is the
 * gap to the server's clock, measured when the answer carrying `endsAt` arrived (clockOffset), so
 * every screen shows the same time whatever its own clock says. Never makes a sound.
 */
export function useCountdown(endsAt: string | null | undefined, offsetMs: number): string | null {
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    if (!endsAt) return;
    const tick = () => setNowMs(Date.now());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 500);
    return () => { window.clearTimeout(first); window.clearInterval(id); };
  }, [endsAt]);
  if (!endsAt || nowMs === null) return null;
  return formatLeft(msLeft(endsAt, offsetMs, nowMs));
}
