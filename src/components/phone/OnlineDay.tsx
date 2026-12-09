'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { useCountdown } from '@/components/table/useCountdown';
import type { TableView } from '@/server/table';
import { SheetHeader } from './TableSheet';

/**
 * Online games, by day: the nominations and the vote going round the circle. All of it is public
 * (the same on every phone); only the voter whose turn it is gets the Yes / No buttons, and only
 * a player who may still nominate gets the Nominate list.
 */

type Online = NonNullable<TableView['online']>;
const nameOf = (table: TableView, seatNumber: number) => table.seats.find(s => s.seatNumber === seatNumber)?.name ?? `Seat ${seatNumber}`;

/** Shown to everyone while a vote goes round. */
export function VoteSheet({ table, vote, mySeatNumber, offsetMs, busy, onVote }: {
  table: TableView; vote: NonNullable<Online['vote']>; mySeatNumber: number; offsetMs: number; busy: boolean;
  onVote: (yes: boolean) => void;
}) {
  const left = useCountdown(vote.turnEndsAt, offsetMs);
  const myTurn = vote.currentSeatNumber === mySeatNumber;
  const yes = vote.settled.filter(v => v.yes).length;
  return (
    <div className="flex flex-1 flex-col items-center justify-between pb-[6dvh] text-center">
      <SheetHeader phase={table.phase} title={`Vote on ${nameOf(table, vote.nomineeSeatNumber)}`} />
      <div className="w-full rounded-2xl bg-ink/75 p-4">
        <p className="font-body text-5xl font-bold text-parchment" aria-label="Votes so far">{yes}</p>
        <p className="text-sm text-mist">yes so far</p>
        <ul className="mx-auto mt-4 flex max-w-sm flex-wrap justify-center gap-2" aria-label="Votes">
          {vote.settled.map(v => (
            <li key={v.seatNumber} className={`rounded-full border px-3 py-1 text-sm ${v.yes ? 'border-gold bg-gold/20 text-parchment' : 'border-mist/30 text-mist'}`}>
              {nameOf(table, v.seatNumber)} · {v.yes ? 'yes' : 'no'}
            </li>
          ))}
        </ul>
        <p className="mt-6 min-h-8 text-xl text-parchment">
          {vote.currentSeatNumber === null ? 'Counting…' : myTurn ? 'Your turn' : `${nameOf(table, vote.currentSeatNumber)} is voting`}
          {left && vote.currentSeatNumber !== null ? ` · ${left}` : ''}
        </p>
      </div>
      <div className="grid w-full grid-cols-2 gap-3">
        {myTurn ? (
          <>
            <Button onClick={() => onVote(true)} disabled={busy} className="min-h-16 text-lg">Yes</Button>
            <Button variant="ghost" onClick={() => onVote(false)} disabled={busy} className="min-h-16 text-lg">No</Button>
          </>
        ) : <div className="col-span-2 min-h-16" aria-hidden />}
      </div>
    </div>
  );
}

/** Today's nominations, and the Nominate list for a player who may still nominate. */
export function NominationsSheet({ table, online, mySeatNumber, canNominate, busy, onNominate, onBack }: {
  table: TableView; online: Online; mySeatNumber: number; canNominate: boolean; busy: boolean;
  onNominate: (seatNumber: number) => void; onBack: () => void;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const nominated = new Set(online.nominations.map(n => n.nomineeSeatNumber));
  const choices = table.seats.filter(s => !nominated.has(s.seatNumber));
  return (
    <div className="flex flex-1 flex-col items-center justify-between pb-[6dvh]">
      <SheetHeader phase={table.phase} title="Nominations" />
      <div className="w-full max-w-sm rounded-2xl bg-ink/75 p-4">
        {online.nominations.length === 0
          ? <p className="text-center text-mist">No nominations yet today.</p>
          : (
            <ul className="flex flex-col gap-2" aria-label="Today's nominations">
              {online.nominations.map(n => (
                <li key={n.nomineeSeatNumber} className={`rounded-xl border px-4 py-2 ${n.onTheBlock ? 'border-blood-bright bg-blood/30' : 'border-gold/20 bg-ink/60'}`}>
                  {nameOf(table, n.nominatorSeatNumber)} nominated <span className="text-parchment">{nameOf(table, n.nomineeSeatNumber)}</span>
                  <span className="float-right text-mist">{n.voteCount === null ? '–' : `${n.voteCount} votes`}{n.onTheBlock ? ' · on the block' : ''}</span>
                </li>
              ))}
            </ul>
          )}
        {canNominate && (
          <div className="mt-6">
            <p className="mb-2 text-center text-mist">Nominate someone</p>
            <div className="grid grid-cols-2 gap-2">
              {choices.map(s => (
                <button key={s.seatNumber} type="button" onClick={() => setPicked(s.seatNumber)} aria-pressed={picked === s.seatNumber}
                  className={`min-h-12 rounded-xl border px-2 ${picked === s.seatNumber ? 'border-gold bg-gold/25 text-parchment' : 'border-gold/30 bg-dusk/60 text-parchment/80'}`}>
                  {s.seatNumber === mySeatNumber ? `${s.name} (you)` : s.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="flex w-full flex-col gap-2">
        {canNominate && (
          <Button disabled={picked === null || busy} onClick={() => picked !== null && onNominate(picked)} className="min-h-14">
            {picked === null ? 'Pick someone' : `Nominate ${nameOf(table, picked)}`}
          </Button>
        )}
        <Button variant="ghost" onClick={onBack} className="min-h-12">Back</Button>
      </div>
    </div>
  );
}

/** Whether this phone's player may nominate now: alive, by day, and not yet today. */
export function mayNominate(table: TableView, mySeatNumber: number, dead: boolean): boolean {
  const online = table.online;
  if (!online || dead || online.vote || !table.phase?.startsWith('D')) return false;
  return !online.nominations.some(n => n.nominatorSeatNumber === mySeatNumber);
}
