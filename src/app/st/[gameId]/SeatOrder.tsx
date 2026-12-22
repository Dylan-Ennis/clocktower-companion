'use client';

import {
  closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useState } from 'react';
import { Select } from '@/components/ui';
import type { StSeat } from './types';

type SeatChoice = { seatNumber: number; name?: string };

function SeatRow({ seat, choices, saving, onMove, onRelease, onRemove }: {
  seat: StSeat;
  choices: SeatChoice[];
  saving: boolean;
  onMove: (seatNumber: number) => void;
  onRelease: (seat: StSeat) => void;
  onRemove: (seat: StSeat) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: seat.id, disabled: saving });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex min-h-14 flex-wrap items-center gap-x-2 rounded-xl border bg-dusk/60 px-3 ${isDragging ? 'z-10 border-gold shadow-lg' : 'border-gold/20'}`}
    >
      <button
        {...attributes}
        {...listeners}
        disabled={saving}
        className="flex h-12 w-8 shrink-0 cursor-grab touch-none items-center justify-center text-mist active:cursor-grabbing disabled:opacity-50"
        aria-label={`Drag ${seat.displayName} to a new seat`}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden><g fill="currentColor">{[4, 9, 14].map(y => [6, 12].map(x => <circle key={`${x}${y}`} cx={x} cy={y} r="1.6" />))}</g></svg>
      </button>
      <div className="w-16 shrink-0">
        <Select aria-label={`Move ${seat.displayName} to seat`} value={seat.seatNumber} disabled={saving}
          onChange={event => onMove(Number(event.currentTarget.value))}>
          {choices.map(({ seatNumber, name }) => (
            <option key={seatNumber} value={seatNumber}>
              {seatNumber}{seatNumber !== seat.seatNumber && (name ? ` · Swap with ${name}` : ' · Open')}
            </option>
          ))}
        </Select>
      </div>
      <span className="min-w-20 flex-1 truncate text-lg">{seat.displayName}</span>
      {seat.released ? (
        <span className="ml-auto text-sm text-ember">released</span>
      ) : (
        <div className="ml-auto flex shrink-0 items-center">
          <button disabled={saving} onClick={() => onRelease(seat)} className="min-h-12 rounded-lg px-2 text-sm text-mist hover:text-parchment disabled:opacity-50">Release</button>
          <button disabled={saving} onClick={() => onRemove(seat)} className="min-h-12 rounded-lg px-2 text-sm text-mist hover:text-blood-bright disabled:opacity-50">Remove</button>
        </div>
      )}
    </li>
  );
}

/** Set players' seat numbers or drag to reorder the occupied seats. */
export function SeatOrder({ seats, playerCount, onMove, onReorder, onRelease, onRemove }: {
  seats: StSeat[];
  playerCount: number;
  onMove: (seatId: string, seatNumber: number) => Promise<void>;
  onReorder: (seatIds: string[]) => Promise<void>;
  onRelease: (seat: StSeat) => void;
  /** Takes a mistaken join out of the lobby altogether. */
  onRemove: (seat: StSeat) => void;
}) {
  const [saving, setSaving] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const seatIds = seats.map(seat => seat.id);
  const namesByNumber = new Map(seats.map(seat => [seat.seatNumber, seat.displayName]));
  const choices = Array.from({ length: playerCount }, (_, index) => ({
    seatNumber: index + 1, name: namesByNumber.get(index + 1),
  }));

  async function changeSeating(change: () => Promise<void>) {
    setSaving(true);
    try {
      await change();
    } finally {
      setSaving(false);
    }
  }

  function onDragEnd(e: DragEndEvent) {
    if (!e.over || saving) return;
    const from = seatIds.indexOf(String(e.active.id));
    const to = seatIds.indexOf(String(e.over.id));
    if (from < 0 || to < 0 || from === to) return;
    void changeSeating(() => onReorder(arrayMove(seatIds, from, to)));
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={seatIds} strategy={verticalListSortingStrategy}>
        <ol aria-busy={saving} className="flex flex-col gap-2">
          {seats.map(seat => (
            <SeatRow key={seat.id} seat={seat} choices={choices} saving={saving} onRelease={onRelease} onRemove={onRemove}
              onMove={seatNumber => changeSeating(() => onMove(seat.id, seatNumber))} />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}
