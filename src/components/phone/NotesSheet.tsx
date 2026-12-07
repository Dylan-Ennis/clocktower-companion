'use client';

import { useState } from 'react';
import { Card, Label } from '@/components/ui';
import { FREE_MAX, loadNotes, NOTE_MAX, saveNotes, type GameNotes } from '@/lib/client/notes';
import type { TableSeatView } from '@/components/table/TableCircle';
import { CHIP, SheetHeader } from './TableSheet';

const FIELD = 'w-full rounded-lg border border-gold/25 bg-ink/70 px-3 text-base text-parchment placeholder:text-mist/60 focus:border-gold focus:outline-none';

/**
 * This player's own notes for the game: a line for each other player and a box for anything else.
 * They are kept in this phone's storage and saved on every change, so a closed tab, a reload or a
 * night arriving loses nothing. They are never sent anywhere.
 */
export function NotesSheet({ gameId, table, mySeatNumber, onBack }: {
  gameId: string;
  table: { phase: string | null; seats: TableSeatView[] };
  mySeatNumber: number;
  onBack: () => void;
}) {
  const [notes, setNotes] = useState<GameNotes>(() => loadNotes(gameId));
  const change = (next: GameNotes) => {
    setNotes(next);
    saveNotes(gameId, next);
  };

  return (
    <div className="flex flex-1 flex-col items-center gap-3 pb-[6dvh]">
      <SheetHeader phase={table.phase} title="My notes" />
      <Card className="w-full">
        <ul className="flex flex-col gap-2">
          {table.seats.map(seat => (
            <li key={seat.seatNumber} className="flex items-center gap-2">
              <span className="w-6 shrink-0 text-right text-sm text-gold">{seat.seatNumber}</span>
              <span className="w-24 shrink-0 truncate font-bold" style={seat.dead ? { color: '#d4453a' } : undefined}>{seat.name}</span>
              {seat.seatNumber === mySeatNumber ? (
                <span className="text-mist">(you)</span>
              ) : (
                <input
                  aria-label={`Note on ${seat.name}`}
                  value={notes.seats[seat.seatNumber] ?? ''}
                  maxLength={NOTE_MAX}
                  autoComplete="off"
                  onChange={e => change({ ...notes, seats: { ...notes.seats, [seat.seatNumber]: e.target.value } })}
                  className={`${FIELD} min-h-11 min-w-0 flex-1`}
                />
              )}
            </li>
          ))}
        </ul>
        <div className="mt-5">
          <Label htmlFor="free-notes">Other notes</Label>
          <textarea
            id="free-notes"
            value={notes.free}
            maxLength={FREE_MAX}
            rows={5}
            onChange={e => change({ ...notes, free: e.target.value })}
            className={`${FIELD} py-2`}
          />
        </div>
      </Card>
      <div className="mt-auto flex w-full flex-col items-center gap-2 text-center">
        <p className="text-sm text-mist">Only on this phone. Nobody else sees it.</p>
        <div className="flex min-h-16 items-center"><button type="button" className={CHIP} onClick={onBack}>Back</button></div>
      </div>
    </div>
  );
}
