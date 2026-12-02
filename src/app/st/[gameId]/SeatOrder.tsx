'use client';

import {
  closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { StSeat } from './types';

function SeatRow({ seat, onRelease, onRemove }: { seat: StSeat; onRelease: (seat: StSeat) => void; onRemove: (seat: StSeat) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: seat.id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex min-h-14 items-center gap-3 rounded-xl border bg-dusk/60 px-3 ${isDragging ? 'z-10 border-gold shadow-lg' : 'border-gold/20'}`}
    >
      <button
        {...attributes}
        {...listeners}
        className="flex h-12 w-10 cursor-grab touch-none items-center justify-center text-mist active:cursor-grabbing"
        aria-label={`Drag ${seat.displayName} to a new seat`}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden><g fill="currentColor">{[4, 9, 14].map(y => [6, 12].map(x => <circle key={`${x}${y}`} cx={x} cy={y} r="1.6" />))}</g></svg>
      </button>
      <span className="w-8 text-center font-display text-gold">{seat.seatNumber}</span>
      <span className="flex-1 truncate text-lg">{seat.displayName}</span>
      {seat.released ? (
        <span className="text-sm text-ember">released</span>
      ) : (
        <>
          <button onClick={() => onRelease(seat)} className="min-h-12 rounded-lg px-3 text-sm text-mist hover:text-parchment">Release</button>
          <button onClick={() => onRemove(seat)} className="min-h-12 rounded-lg px-3 text-sm text-mist hover:text-blood-bright">Remove</button>
        </>
      )}
    </li>
  );
}

/** Drag players into clockwise seat order (seat 1 first). */
export function SeatOrder({ seats, onReorder, onRelease, onRemove }: {
  seats: StSeat[];
  onReorder: (seatIds: string[]) => void;
  onRelease: (seat: StSeat) => void;
  /** Takes a mistaken join out of the lobby altogether. */
  onRemove: (seat: StSeat) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  function onDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    const ids = seats.map(s => s.id);
    onReorder(arrayMove(ids, ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id))));
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={seats.map(s => s.id)} strategy={verticalListSortingStrategy}>
        <ol className="flex flex-col gap-2">
          {seats.map(s => <SeatRow key={s.id} seat={s} onRelease={onRelease} onRemove={onRemove} />)}
        </ol>
      </SortableContext>
    </DndContext>
  );
}
