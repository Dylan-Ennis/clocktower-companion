'use client';

import { storage } from '@/lib/client/api';
import { useEffect, useState } from 'react';
import { TravellerHelpButton } from './TravellerHelp';
import type { TableRoleGuess, TableSeatView } from '@/components/table/TableCircle';
import { roleIconUrl } from '@/lib/characters/roleIcons';
import { scriptSheet } from '@/lib/characters/sheet';
import { loadRoleGuesses, roleGuessScope, saveRoleGuess } from '@/lib/client/roleGuesses';
import { phaseLabel } from './phase';
import { DrawingTable } from './DrawingTable';
import { RoleGuessPicker } from './RoleGuessPicker';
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
 * Public table facts with this phone's private drawings and role guesses.
 */
export function TableSheet({ gameId, mySeatNumber, table, timer, onBack, onHelp, book, onChange, warning }: {
  gameId: string;
  mySeatNumber: number;
  table: { scriptId: string; customRoleIds?: readonly string[]; phase: string | null; seats: TableSeatView[] };
  /** The day timer as text, or null when none is running. */
  timer: string | null;
  onBack: () => void;
  /** Opens the Traveller pop-up. Given only while a Traveller is at the table. */
  onHelp?: () => void;
  book: DrawingBook;
  onChange: (day: string, strokes: Stroke[]) => void;
  warning: string;
}) {
  const scope = roleGuessScope(gameId, mySeatNumber);
  const [guesses, setGuesses] = useState(() => loadRoleGuesses(scope, table.seats));
  const [guessingSeat, setGuessingSeat] = useState<number | null>(null);
  const [hidden,conceal]=useState(()=>storage.get<boolean>(scope+'hidden')===true);
  function toggle() {
    setGuessingSeat(null);
    storage.set(scope+'hidden',!hidden);
    conceal(!hidden);
  }
  const [guessWarning, setGuessWarning] = useState(false);
  const player = table.seats.find(seat => seat.seatNumber === guessingSeat);
  const groups = scriptSheet(table.scriptId, table.customRoleIds);
  const roles = new Map(groups.flatMap(group => group.characters.map(role => [role.id, role])));
  const markers = new Map<number, TableRoleGuess>();
  for (const seat of table.seats) {
    const role = roles.get(guesses[seat.seatNumber]);
    if (role) markers.set(seat.seatNumber, { name: role.name, iconUrl: roleIconUrl(table.scriptId, role.id) });
  }

  useEffect(() => {
    const onStorage = ({ key }: StorageEvent) => {
      if (key===scope+'hidden') {conceal(storage.get<boolean>(key)===true);setGuessingSeat(null);}
      if (key === null || key.startsWith(scope)) setGuesses(loadRoleGuesses(scope, table.seats));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [scope, table.seats]);

  function chooseRole(roleId: string | null) {
    if (!player) return;
    const { seatNumber } = player;
    setGuessWarning(!saveRoleGuess(scope, seatNumber, roleId));
    setGuesses(previous => {
      const next = { ...previous };
      if (roleId === null) delete next[seatNumber];
      else next[seatNumber] = roleId;
      return next;
    });
    setGuessingSeat(null);
  }

  return (
    <div data-table-sheet className="flex flex-1 min-h-0 flex-col items-center gap-2">
      <SheetHeader phase={table.phase} title="The table" timer={timer} />
      <DrawingTable hidden={hidden} toggle={toggle} book={book} phase={table.phase} seats={table.seats} onChange={onChange} guesses={markers}
        onSeatPress={seat => setGuessingSeat(seat.seatNumber)} />
      {!hidden && warning && <p role="alert" className="text-center text-blood-bright">{warning}</p>}
      {!hidden && guessWarning && <p role="alert" className="text-center text-blood-bright">Your guess could not be saved on this phone.</p>}
      <div className="flex min-h-16 shrink-0 w-full items-center justify-center gap-3">
        <button type="button" className={CHIP} onClick={onBack}>Back</button>
        {onHelp && <TravellerHelpButton onClick={onHelp} />}
      </div>
      {!hidden && player && (
        <RoleGuessPicker scriptId={table.scriptId} groups={groups} playerName={player.name}
          currentGuess={guesses[player.seatNumber]} onSelect={chooseRole} onDismiss={() => setGuessingSeat(null)} />
      )}
    </div>
  );
}
