'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { phaseKind, phaseLabel } from '@/components/phone/phase';
import { Sky } from '@/components/sky/Sky';
import { TableCircle, type TableCentre } from '@/components/table/TableCircle';
import { useCountdown } from '@/components/table/useCountdown';
import { api, ApiError } from '@/lib/client/api';
import { clockOffset, steadyOffset } from '@/lib/client/countdown';
import { useDoorbell } from '@/lib/client/useDoorbell';
import type { TableView } from '@/server/table';

const POLL_MS = 4000;
const noopSubscribe = () => () => {};
const PORTRAIT = '(orientation: portrait)';
function onTurn(cb: () => void) {
  const mq = window.matchMedia(PORTRAIT);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

type Answer = TableView & { channelKey: string };

/**
 * The table for a TV or shared screen. Only for looking: nothing here can be pressed. It asks the
 * server again every few seconds, when the doorbell rings and when the screen wakes, so it keeps
 * itself right with nobody touching it.
 */
export function TableScreen() {
  const roomCode = useParams<{ roomCode: string }>().roomCode.toUpperCase();
  // The view, with the gap to the server's clock measured as it arrived (for the timer).
  const [got, setGot] = useState<{ view: Answer; offsetMs: number } | null>(null);
  const [missing, setMissing] = useState(false);
  // Two failed tries in a row means the connection is gone: say so, so nobody trusts an old table.
  const failures = useRef(0);
  const [offline, setOffline] = useState(false);
  const host = useSyncExternalStore(noopSubscribe, () => window.location.host, () => '');
  const portrait = useSyncExternalStore(onTurn, () => window.matchMedia(PORTRAIT).matches, () => false);

  // Only the newest answer counts: an older one landing late is dropped.
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const view = await api<Answer>(`/api/rooms/${encodeURIComponent(roomCode)}/table`);
      if (mine !== latest.current) return;
      const measured = clockOffset(view.now, Date.now());
      setGot(had => ({ view, offsetMs: steadyOffset(had ? had.offsetMs : null, measured) }));
      setMissing(false);
      failures.current = 0;
      setOffline(false);
    } catch (err) {
      if (mine !== latest.current) return;
      // No such room: say so, and keep asking in case the code was typed before the game was made.
      // Any other failure (no signal): keep showing what we have, and say so after a second miss.
      if (err instanceof ApiError && err.code === 'NOT_FOUND') { setGot(null); setMissing(true); failures.current = 0; setOffline(false); }
      else if (++failures.current >= 2) setOffline(true);
    }
  }, [roomCode]);

  useEffect(() => {
    const first = window.setTimeout(refresh, 0);
    const id = window.setInterval(refresh, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);
  useDoorbell(got?.view.channelKey, refresh);

  const view = got?.view ?? null;
  const playing = view?.status === 'in_progress';
  const kind = playing ? phaseKind(view.phase) : null;
  useEffect(() => {
    if (kind) document.body.dataset.phase = kind;
    else delete document.body.dataset.phase;
    return () => { delete document.body.dataset.phase; };
  }, [kind]);

  const left = useCountdown(playing ? view.timer?.endsAt : null, got?.offsetMs ?? 0);

  let centre: TableCentre | undefined;
  if (view?.status === 'ended') centre = { label: 'Game over', main: view.winningTeam === 'evil' ? 'Evil wins' : view.winningTeam === 'good' ? 'Good wins' : undefined };
  else if (playing) centre = { label: phaseLabel(view.phase), main: left ?? undefined };
  else if (view) centre = { label: 'Room code', main: view.roomCode, sub: `Join at ${host || 'this site'}/join` };

  return (
    <main className="fixed inset-0 flex items-center justify-center p-[2vmin]">
      <Sky kind={view ? (kind ?? 'night') : null} />
      <h1 className="sr-only">The table for room {roomCode}</h1>
      {view && (
        <TableCircle seats={view.seats} shape={portrait ? 'tall' : 'wide'} pill={kind === 'day'} centre={centre} className="h-full w-full" />
      )}
      {offline && (
        <p role="status" className="fixed inset-x-0 top-[2vmin] mx-auto w-fit rounded-lg border border-ember/60 bg-ink/85 px-4 py-2 text-parchment">
          Connection lost — retrying…
        </p>
      )}
      {missing && (
        <div className="rounded-2xl bg-ink/80 p-6 text-center">
          <p className="text-2xl">No game with that room code</p>
          <p className="mt-2 text-mist">{roomCode}</p>
          <Link href="/table" className="mt-4 inline-block text-gold underline">Try another code</Link>
        </div>
      )}
    </main>
  );
}
