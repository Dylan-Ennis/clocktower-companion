'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { useCountdown } from '@/components/table/useCountdown';
import type { TableView } from '@/server/table';
import { TableCircle, voteMarks } from '@/components/table/TableCircle';
import { SheetHeader } from './TableSheet';
import { TravellerHelpButton } from './TravellerHelp';

/**
 * Online games, by day: the nominations and the vote going round the circle. All of it is public
 * (the same on every phone); only the voter whose turn it is gets the Yes / No buttons, and only
 * a player who may still nominate gets the Nominate list.
 */

type Online = NonNullable<TableView['online']>;
type Vote = NonNullable<Online['vote']>;
const nameOf = (table: TableView, seatNumber: number | null) => seatNumber === null ? 'The Storyteller'
  : table.seats.find(s => s.seatNumber === seatNumber)?.name ?? `Seat ${seatNumber}`;

function masterReminder(table: TableView, vote: Vote, seat: number): string {
  const master = nameOf(table, seat);
  const ballot = vote.settled.find(v => v.seatNumber === seat);
  if (ballot) return `Your master ${master} voted ${ballot.yes ? 'Yes' : 'No'}.`;
  if (!vote.order.includes(seat)) return `Your master ${master} has no vote. Vote No.`;
  if (!vote.raisedSeatNumbers) return `Vote Yes only if your master ${master} votes Yes too.`;
  return vote.raisedSeatNumbers.includes(seat)
    ? `Your master ${master} has their hand up. You may vote Yes.`
    : `Your master ${master} has their hand down. Hold your vote.`;
}

/**
 * Shown to everyone while a vote goes round: who is on trial in large letters, then the table with
 * whose turn it is (a glowing seat), who is next, and the votes so far.
 */
export function VoteSheet({ table, vote, mySeatNumber, offsetMs, busy, masterSeatNumber, onVote, onHand }: {
  table: TableView; vote: Vote; mySeatNumber: number; offsetMs: number; busy: boolean;
  masterSeatNumber?: number;
  onVote: (yes: boolean) => void;
  onHand: (raised: boolean) => void;
}) {
  const left = useCountdown(vote.turnEndsAt, offsetMs);
  const myTurn = vote.currentSeatNumber === mySeatNumber;
  const marks = voteMarks(vote);
  const at = vote.currentSeatNumber === null ? -1 : vote.order.indexOf(vote.currentSeatNumber);
  const next = at >= 0 ? vote.order[at + 1] ?? null : null;
  const canSignal = vote.raisedSeatNumbers && at >= 0 && vote.order.indexOf(mySeatNumber) > at;
  const handUp = vote.raisedSeatNumbers?.includes(mySeatNumber);
  const who = (n: number | null) => (n === mySeatNumber ? 'you' : nameOf(table, n));
  const nominee = nameOf(table, vote.nomineeSeatNumber);
  return (
    <div className="flex flex-1 flex-col items-center justify-between gap-2 text-center [overflow-wrap:anywhere]">
      <div className="w-full">
        <p className="sky-ink font-display text-sm uppercase tracking-[0.3em] text-gold">
          {who(vote.nominatorSeatNumber) === 'you' ? 'You' : nameOf(table, vote.nominatorSeatNumber)} nominated
        </p>
        <h1 className="mx-auto mt-1 w-fit max-w-full rounded-2xl bg-ink/80 px-4 py-1 font-display text-parchment">
          <span className="sr-only">Vote on </span>
          <span className="text-[clamp(1.5rem,5.6dvh,3rem)] leading-none tracking-wide">{vote.nomineeSeatNumber === mySeatNumber ? `${nominee} (you)` : nominee}</span>
        </h1>
      </div>

      <TableCircle
        seats={table.seats}
        shape="tall"
        pill
        votes={marks}
        centre={{ label: 'Yes', main: String(vote.voteCount ?? marks.yes.length) }}
        className="h-[calc(94dvh-22rem)] min-h-44 w-full"
      />

      <div className="w-full rounded-2xl bg-ink/80 px-4 py-2">
        <p className="min-h-8 text-2xl text-parchment">
          {vote.currentSeatNumber === null ? 'Counting…' : myTurn ? 'Your turn' : `${nameOf(table, vote.currentSeatNumber)} is voting`}
          {left && vote.currentSeatNumber !== null && <span className="ml-2 tabular-nums text-gold">{left}</span>}
        </p>
        <p className="min-h-6 text-mist">{next !== null ? `Next: ${who(next)}` : vote.currentSeatNumber !== null ? 'Last to vote' : ''}</p>
        {masterSeatNumber !== undefined && (
          <p className="mt-1 text-lg leading-snug text-gold" role="status">{masterReminder(table, vote, masterSeatNumber)}</p>
        )}
      </div>
      <div className="grid w-full grid-cols-2 gap-3">
        {myTurn ? (
          <>
            <Button onClick={() => onVote(true)} disabled={busy} className="min-h-16 text-lg">Yes</Button>
            <Button variant="ghost" onClick={() => onVote(false)} disabled={busy} className="min-h-16 text-lg">No</Button>
          </>
        ) : canSignal ? (
          <div className="col-span-2">
            <Button variant="ghost" aria-pressed={handUp} disabled={busy} onClick={() => onHand(!handUp)}>
              {handUp ? 'Lower hand' : 'Raise hand'}
            </Button>
            <p className="mt-1 text-base text-parchment">
              {handUp ? 'Your hand is up. You can still change your mind.' : 'Signal Yes now. Vote when called.'}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A Traveller's exile: every phone answers at once, and can change its answer until the Storyteller closes it. */
export function ExileSheet({ table, exile, mySeatNumber, busy, onAnswer, onHelp }: {
  table: TableView; exile: NonNullable<Online['exile']>; mySeatNumber: number; busy: boolean;
  onAnswer: (supported: boolean) => void; onHelp: () => void;
}) {
  const traveller = table.seats.find(s => s.seatNumber === exile.travellerSeatNumber);
  const who = (n: number) => (n === mySeatNumber ? 'you' : nameOf(table, n));
  const mine = !exile.answeredSeatNumbers.includes(mySeatNumber) ? null : exile.supportSeatNumbers.includes(mySeatNumber);
  return (
    <div className="flex flex-1 flex-col items-center justify-between gap-4 pb-[4dvh] text-center">
      <SheetHeader phase={table.phase} title="Exile" />
      <div className="w-full max-w-sm rounded-2xl bg-ink/80 p-5 [overflow-wrap:anywhere]">
        <h2 className="text-3xl">Exile {nameOf(table, exile.travellerSeatNumber)}{exile.travellerSeatNumber === mySeatNumber ? ' (you)' : ''}?</h2>
        <div className="mt-1 flex items-center justify-center gap-2">
          <p className="text-violet-300">{traveller?.travellerRole}</p>
          <TravellerHelpButton onClick={onHelp} />
        </div>
        <p className="text-mist">Called by {exile.calledBySeatNumber === null ? 'the Storyteller' : who(exile.calledBySeatNumber)}</p>
        <p className="mt-4 text-xl">{exile.supportSeatNumbers.length} support · {exile.needed} needed of {exile.playerCount}</p>
        <p className="mt-1 min-h-6 text-mist">{exile.supportSeatNumbers.map(who).join(', ')}</p>
      </div>
      <div className="w-full">
        <p className="mb-2 min-h-6 text-parchment">
          <span className="rounded-full bg-ink/80 px-3 py-1">{mine === null ? 'Do you support it?' : mine ? 'You support it' : "You don't support it"}</span>
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Button variant={mine === false ? 'ghost' : 'primary'} aria-pressed={mine === true} disabled={busy} className="min-h-16" onClick={() => onAnswer(true)}>Support</Button>
          <Button variant={mine === false ? 'primary' : 'ghost'} aria-pressed={mine === false} disabled={busy} className="min-h-16" onClick={() => onAnswer(false)}>Don&apos;t support</Button>
        </div>
      </div>
    </div>
  );
}

/** Today's nominations, and the Nominate list for a player who may still nominate. */
export function NominationsSheet({ table, online, mySeatNumber, canNominate, busy, onNominate, onCallExile, onBack }: {
  table: TableView; online: Online; mySeatNumber: number; canNominate: boolean; busy: boolean;
  onNominate: (seatNumber: number) => void; onCallExile: (seatNumber: number) => void; onBack: () => void;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const nominated = new Set(online.nominations.map(n => n.nomineeSeatNumber));
  const choices = table.seats.filter(s => !s.travellerRole && (online.butcherSeatNumber === mySeatNumber || !nominated.has(s.seatNumber)));
  const exilable = table.seats.filter(s => s.travellerRole && !s.dead && !online.exiledTodaySeatNumbers.includes(s.seatNumber));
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
        {online.executionDone && !online.butcherSeatNumber && (
          <p className="mt-3 text-center text-mist">Today&apos;s execution is done.</p>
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
        {exilable.length > 0 && (
          <div className="mt-6 text-center">
            <p className="mb-2 text-mist">Call an exile (the dead can too)</p>
            <div className="flex flex-col gap-2">
              {exilable.map(s => (
                <Button key={s.seatNumber} variant="ghost" disabled={busy} onClick={() => onCallExile(s.seatNumber)}>
                  Exile {s.name} · {s.travellerRole}
                </Button>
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
  if (online.bishop) return false;
  if (online.butcherSeatNumber !== undefined) return mySeatNumber === online.butcherSeatNumber;
  if (online.executionDone) return false;
  return !online.nominations.some(n => n.nominatorSeatNumber === mySeatNumber);
}
