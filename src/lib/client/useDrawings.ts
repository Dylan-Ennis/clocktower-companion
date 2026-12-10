'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteDrawing, emptyBook, observeTable, readDrawing, writeDrawing, type DrawingBook, type Stroke } from './drawings';
import type { TableSeatView } from '@/components/table/TableCircle';

export function useDrawings(gameId: string) {
  const [book, setBook] = useState<DrawingBook>(emptyBook);
  const [warning, setWarning] = useState('');
  const current = useRef(emptyBook());
  const phase = useRef<string | null>(null);
  const ended = useRef(false);
  const queue = useRef(Promise.resolve());
  const fail = useCallback(() => setWarning('Drawings could not be saved on this phone. Keep this page open.'), []);
  // All operations, including hydration and cleanup, run in order.
  const enqueue = useCallback((task: () => Promise<void>) => {
    queue.current = queue.current.then(task).catch(fail);
  }, [fail]);
  useEffect(() => {
    let active = true;
    queue.current = queue.current.then(async () => {
      current.current = emptyBook();
      if (active) setBook(current.current);
      const saved = await readDrawing();
      if (!active) return;
      current.current = saved?.gameId === gameId && saved.book.version === 1 ? saved.book : emptyBook();
      if (saved && saved.gameId !== gameId) await deleteDrawing();
      setBook(current.current);
    }).catch(fail);
    return () => { active = false; };
  }, [gameId, fail]);

  const observe = useCallback((nextPhase: string | null, seats: TableSeatView[] | null, isEnded: boolean) => {
    phase.current = nextPhase;
    ended.current = isEnded;
    enqueue(async () => {
      if (isEnded) {
        current.current = emptyBook();
        setBook(current.current);
        await deleteDrawing();
      } else if (seats) {
        current.current = observeTable(current.current, nextPhase, seats);
        setBook(current.current);
        await writeDrawing(gameId, current.current);
      }
    });
  }, [enqueue, gameId]);
  function change(day: string, strokes: Stroke[]) {
    if (ended.current || phase.current !== day) return;
    enqueue(async () => {
      const entry = current.current.days[day];
      if (!entry || entry.archived) return;
      current.current = { ...current.current, days: { ...current.current.days, [day]: { ...entry, strokes } } };
      setBook(current.current);
      await writeDrawing(gameId, current.current);
    });
  }
  return { book, warning, observe, change };
}
