'use client';

import { TableCircle, type TableSeatView } from '@/components/table/TableCircle';
import { phaseKind, phaseLabel } from './phase';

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
 * The table, on a phone: the same picture the TV shows, for when there is no TV. Public, so it is
 * the same on every phone and shows no character. Laid out like the shared screen: the phase (and
 * the timer) on top, "Back" where the two buttons were.
 */
export function TableSheet({ table, timer, onBack }: {
  table: { phase: string | null; seats: TableSeatView[] };
  /** The day timer as text, or null when none is running. */
  timer: string | null;
  onBack: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-between pb-[6dvh]">
      <SheetHeader phase={table.phase} title="The table" timer={timer} />
      <TableCircle
        seats={table.seats}
        shape="tall"
        pill={phaseKind(table.phase) === 'day'}
        className="h-[calc(94dvh-14rem)] min-h-56 w-full"
      />
      <div className="flex min-h-16 w-full items-center justify-center">
        <button type="button" className={CHIP} onClick={onBack}>Back</button>
      </div>
    </div>
  );
}
