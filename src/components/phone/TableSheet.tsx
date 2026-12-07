'use client';

import { TableCircle, type TableSeatView } from '@/components/table/TableCircle';
import { phaseKind, phaseLabel } from './phase';

/** The small round buttons on the shared screen and its sheets (the grimoire's chip, on a dark backing). */
export const CHIP = 'min-h-11 rounded-full border border-gold/40 bg-ink/70 px-5 text-base text-parchment/90 hover:border-gold hover:text-parchment';

/**
 * The table, on a phone: the same picture the TV shows, for when there is no TV. Public, so it is
 * the same on every phone and shows no character.
 */
export function TableSheet({ table, timer, onBack }: {
  table: { phase: string | null; seats: TableSeatView[] };
  /** The day timer as text, or null when none is running. */
  timer: string | null;
  onBack: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <div><button type="button" className={CHIP} onClick={onBack}>Back</button></div>
      <h1 className="sr-only">The table</h1>
      <TableCircle
        seats={table.seats}
        shape="tall"
        pill={phaseKind(table.phase) === 'day'}
        centre={{ label: phaseLabel(table.phase), main: timer ?? undefined }}
        className="h-[calc(100dvh-8rem)] w-full"
      />
    </div>
  );
}
