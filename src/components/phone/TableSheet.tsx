'use client';

import { type TableSeatView } from '@/components/table/TableCircle';
import { phaseLabel } from './phase';
import { DrawingTable } from './DrawingTable';
import type { DrawingBook, Stroke } from '@/lib/client/drawings';

/** The small round buttons on the shared screen and its sheets (the grimoire's chip, on a dark backing). */
export const CHIP = 'min-h-11 rounded-full border border-gold/40 bg-ink/70 px-5 text-base text-parchment/90 hover:border-gold hover:text-parchment';

/** The top of a sheet, in the shared screen's own lettering: the phase, then what this sheet is. */
export function SheetHeader({ phase, title, timer }: { phase: string | null; title: string; timer?: string | null }) {
  return (
    <div className="text-center">
      <p className="sky-ink min-h-6 font-display text-sm uppercase tracking-[0.3em] text-gold">{phaseLabel(phase)}</p>
      <h1 className="sky-ink font-display text-sm font-normal uppercase tracking-[0.25em] text-mist">{title}</h1>
      {timer != null && (
        <p className="mx-auto mt-1 w-fit whitespace-nowrap rounded-full bg-ink/85 px-5 py-0.5 text-2xl font-bold tabular-nums text-parchment">{timer}</p>
      )}
    </div>
  );
}

/**
 * Public table facts with this phone's private drawing overlay and read-only day history.
 * Drawing data never goes to the shared screen or other players.
 */
export function TableSheet({ table, timer, onBack, book, onChange, warning }: {
  table: { phase: string | null; seats: TableSeatView[] };
  /** The day timer as text, or null when none is running. */
  timer: string | null;
  onBack: () => void;
  book: DrawingBook;
  onChange: (day: string, strokes: Stroke[]) => void;
  warning: string;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-between gap-2 pb-[6dvh]">
      <SheetHeader phase={table.phase} title="The table" timer={timer} />
      <DrawingTable book={book} phase={table.phase} seats={table.seats} onChange={onChange} />
      {warning && <p role="alert" className="text-center text-blood-bright">{warning}</p>}
      <div className="flex min-h-16 w-full items-center justify-center">
        <button type="button" className={CHIP} onClick={onBack}>Back</button>
      </div>
    </div>
  );
}
