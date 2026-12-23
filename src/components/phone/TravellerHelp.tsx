'use client';

import { useEffect, useId, useRef } from 'react';
import { Button } from '@/components/ui';
import { exileNeeded } from '@/lib/rules/exile';
import type { TableView } from '@/server/table';

/** The small round button that opens the pop-up. */
export function TravellerHelpButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="How Travellers and exile work"
      className="h-11 w-11 shrink-0 rounded-full border border-violet-300/50 bg-ink/80 text-lg text-violet-300">?</button>
  );
}

/**
 * What each Traveller at the table does, and how Travellers and exile work. Everything here is
 * public: never whose side a Traveller is on. Only shown while the phone waits.
 */
export function TravellerHelp({ seats, onClose }: { seats: TableView['seats']; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onClose(); }}
      // The content fills the dialog, so a click on the dialog itself is a click outside.
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-2xl border border-violet-300/40 bg-night p-0 text-parchment shadow-xl backdrop:bg-black/70"
    >
      <div className="flex max-h-[80dvh] flex-col">
        <header className="flex shrink-0 items-center justify-between gap-3 px-4 pt-3">
          <h2 id={titleId} className="text-xl">Travellers</h2>
          <Button variant="quiet" block={false} className="px-3" aria-label="Close" onClick={onClose}>×</Button>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-5 [overflow-wrap:anywhere]">
          <ul className="space-y-3">
            {seats.filter(s => s.travellerRole).map(s => (
              <li key={s.seatNumber}>
                <p className="text-violet-300">{s.name} · {s.travellerRole}</p>
                <p>{s.travellerAbility ?? 'Ask the Storyteller what they do.'}</p>
              </li>
            ))}
          </ul>
          <section>
            <h3 className="text-gold">What is a Traveller?</h3>
            <p>Someone who joins late or may leave early. Everyone knows their character, but not which side they&apos;re on.</p>
          </section>
          <section>
            <h3 className="text-gold">How does exile work?</h3>
            <p>
              By day, anyone can call for a Traveller&apos;s exile, even a dead player. Everyone can support it, and it doesn&apos;t
              cost a ghost vote. It needs at least half of all players: {exileNeeded(seats.length)} of {seats.length} right now. It isn&apos;t an execution.
            </p>
          </section>
        </div>
      </div>
    </dialog>
  );
}
