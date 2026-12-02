'use client';

import { useEffect, useRef } from 'react';

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/**
 * Listens on this screen's doorbell channel and calls onRing when the server says
 * "something changed". The message carries no data; the screen then fetches its own view.
 * Without Supabase settings this does nothing, and the screen's polling covers it.
 * Never vibrates and never makes a sound.
 */
export function useDoorbell(channelKey: string | null | undefined, onRing: () => void): void {
  const ringRef = useRef(onRing);
  useEffect(() => { ringRef.current = onRing; }, [onRing]);

  useEffect(() => {
    if (!channelKey || !URL || !KEY) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    import('@supabase/realtime-js')
      .then(({ RealtimeClient }) => {
        if (cancelled) return;
        const client = new RealtimeClient(`${URL.replace(/\/+$/, '')}/realtime/v1`, { params: { apikey: KEY } });
        const channel = client.channel(channelKey);
        channel.on('broadcast', { event: 'refresh' }, () => ringRef.current()).subscribe();
        cleanup = () => {
          client.removeChannel(channel).catch(() => {});
          client.disconnect().catch(() => {});
        };
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [channelKey]);
}
