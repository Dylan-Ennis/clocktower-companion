'use client';

import { useState } from 'react';
import { Button, Select } from '@/components/ui';
import { exileNeeded } from '@/lib/rules/exile';
import type { DayView, StView } from './types';

export const exileSaveLabel = (count: number, needed: number) => (count >= needed ? 'Save: exiled' : 'Save: not exiled');

const RESULT = { passed: 'exiled', passed_survived: 'passed, but they live', failed: 'not exiled', cancelled: 'cancelled' } as const;

/** Exiling a Traveller: the hands counted at the table, or online the one the phones are answering. */
export function ExileBox({ view, day, nameOf, onExile }: {
  view: StView; day: DayView; nameOf: (id: string) => string; 
  /** Resolves to whether it was saved. */
  onExile: (body: Record<string, unknown>) => Promise<boolean>;
}) {
  const [picked, setPicked] = useState('');
  const [caller, setCaller] = useState('');
  const [count, setCount] = useState(0);
  const [survives, setSurvives] = useState(false);
  const [busy, setBusy] = useState(false);
  const called = new Set(day.exiles.filter(e => e.outcome !== 'cancelled').map(e => e.travellerSeatId));
  const choices = view.seats.filter(s => s.travellerRole && s.isAlive && !called.has(s.id));
  const open = day.exiles.find(e => e.outcome === null);
  if (choices.length === 0 && day.exiles.length === 0) return null;

  // Someone else's change can take the picked Traveller off the list.
  const traveller = choices.some(s => s.id === picked) ? picked : '';
  const players = view.seats.length;
  const needed = open?.needed ?? exileNeeded(players);
  const passes = (open?.supportCount ?? count) >= needed;
  const subject = open?.travellerSeatId ?? traveller;
  const protectedToday = !day.impairedSeatIds.includes(subject) && !!view.travellerUses?.some(use =>
    use.seatId === subject && use.ability === 'deviant' && use.phase === day.phase);
  const passingLabel = passes && (survives || protectedToday) ? 'survives exile' : 'exiled';
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    const saved = await onExile(body);
    setBusy(false);
    // Keep what was entered when it couldn't be saved.
    if (!saved) return;
    setPicked('');
    setCaller('');
    setCount(0);
    setSurvives(false);
  };
  const livesOn = passes && (protectedToday ? <p className="text-sm text-mist">The Deviant is protected today.</p> : (
    <label className="flex min-h-12 items-center gap-2 text-sm">
      <input type="checkbox" className="h-5 w-5 accent-gold" checked={survives} onChange={e => setSurvives(e.target.checked)} />
      An ability keeps them alive
    </label>
  ));

  return (
    <section aria-label="Exile" className="mt-4 rounded-lg border border-violet-300/30 p-3">
      <h3 className="text-violet-300">Exile a Traveller</h3>
      {open ? (
        <div className="mt-2 flex flex-col gap-1">
          <p>
            {nameOf(open.travellerSeatId)}{open.calledBySeatId && <span className="text-mist"> · called by {nameOf(open.calledBySeatId)}</span>}
          </p>
          <p>{open.supportCount} support · {open.needed} needed of {open.playerCount} · {open.answeredSeatIds.length} of {open.playerCount} answered</p>
          {open.supportSeatIds.length > 0 && <p className="text-sm text-mist">{open.supportSeatIds.map(nameOf).join(', ')}</p>}
          {livesOn}
          <Button className="mt-1" block={false} disabled={busy} onClick={() => send({ action: 'close', passes, survives: passes && survives })}>
            Close: {passes ? passingLabel : 'not exiled'}
          </Button>
        </div>
      ) : choices.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          <Select aria-label="Traveller to exile" value={traveller} onChange={e => setPicked(e.target.value)}>
            <option value="">Which Traveller?</option>
            {choices.map(s => <option key={s.id} value={s.id}>{s.displayName} · {s.travellerRole}</option>)}
          </Select>
          {day.playMode === 'online' ? (
            <Button block={false} disabled={busy || !traveller} onClick={() => send({ action: 'call', travellerSeatId: traveller })}>Call exile</Button>
          ) : traveller && (
            <>
              <Select aria-label="Exile called by" value={caller} onChange={e => setCaller(e.target.value)}>
                <option value="">Called by (optional)</option>
                {view.seats.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
              </Select>
              <div className="flex flex-wrap items-center gap-3">
                <span>Hands up:</span>
                <Button variant="ghost" block={false} aria-label="One hand fewer" disabled={count === 0} onClick={() => setCount(c => c - 1)}>−</Button>
                <output aria-label="Hands up" className="min-w-8 text-center text-2xl tabular-nums">{count}</output>
                <Button variant="ghost" block={false} aria-label="One hand more" disabled={count >= players} onClick={() => setCount(c => c + 1)}>+</Button>
                <span className="text-mist">{needed} needed of {players}</span>
              </div>
              {livesOn}
              <Button block={false} disabled={busy} onClick={() => send({
                action: 'record', travellerSeatId: traveller, calledBySeatId: caller || null, supportCount: count, survives: passes && survives,
              })}>{passes && passingLabel !== 'exiled' ? `Save: ${passingLabel}` : exileSaveLabel(count, needed)}</Button>
            </>
          )}
        </div>
      )}
      {day.exiles.some(e => e.outcome) && (
        <ul aria-label="Today's exiles" className="mt-2">
          {day.exiles.map(e => e.outcome && (
            <li key={e.id} className="flex items-center justify-between gap-2">
              <span>{nameOf(e.travellerSeatId)} <span className="text-mist">{RESULT[e.outcome]} · {e.supportCount} of {e.playerCount}</span></span>
              <button className="min-h-12 px-2 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline"
                aria-label={`Undo ${nameOf(e.travellerSeatId)}'s exile`} disabled={busy} onClick={() => send({ action: 'undo', exileId: e.id })}>Undo</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
