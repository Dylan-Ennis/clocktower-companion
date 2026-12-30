import { keepSeatFractions, type SeatFractions } from '@/components/table/layout';
import type { TableSeatView } from '@/components/table/TableCircle';

export type Stroke = { color: string; width: number; points: [number, number][] };
export type DrawingDay = { seats: TableSeatView[]; strokes: Stroke[]; archived: boolean; seatFractions?: SeatFractions };
export type DrawingBook = { version: 1; days: Record<string, DrawingDay> };
export const emptyBook = (): DrawingBook => ({ version: 1, days: {} });

/** Observe public phases even when the drawing sheet is closed. Never invent missed days. */
export function observeTable(book: DrawingBook, phase: string | null, seats: TableSeatView[]): DrawingBook {
  if (!phase) return book;
  const days = { ...book.days };
  for (const [key, day] of Object.entries(days)) {
    if (key !== phase && !day.archived) days[key] = { ...day, archived: true };
  }
  if (phase.startsWith('D')) {
    const previous = Object.keys(days).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)))[0];
    const existing = days[phase];
    if (!existing) {
      const prior = previous ? days[previous] : undefined;
      days[phase] = { seats: structuredClone(seats), strokes: structuredClone(prior?.strokes ?? []), archived: false,
        seatFractions: keepSeatFractions(prior?.seats ?? [], seats, prior?.seatFractions) };
    } else if (!existing.archived) {
      days[phase] = { ...existing, seats: structuredClone(seats),
        seatFractions: keepSeatFractions(existing.seats, seats, existing.seatFractions) };
    }
  }
  return { version: 1, days };
}

// A single active game's private vectors. Transactions serialize saves and deletion.
export async function drawingStorage<T>(operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('cc_drawings', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('active');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Drawing storage is blocked'));
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('active', 'readwrite');
      const request = operation(tx.objectStore('active'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Drawing storage failed'));
    });
  } finally { db.close(); }
}

export type SavedDrawing = { gameId: string; book: DrawingBook };
export const readDrawing = () => drawingStorage<SavedDrawing | undefined>(s => s.get('game'));
export const writeDrawing = (gameId: string, book: DrawingBook) => drawingStorage(s => s.put({ gameId, book }, 'game'));
export const deleteDrawing = () => drawingStorage(s => s.clear());
