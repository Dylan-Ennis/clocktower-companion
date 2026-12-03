'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Input, Select } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { WIN_REASONS, type WinReason } from '@/lib/rules/day';
import { api } from '@/lib/client/api';
import type { StView } from './types';

type Act = (fn: () => Promise<unknown>) => Promise<void>;

export const REASON_LABEL: Record<WinReason, string> = {
  demon_executed: 'The Demon was executed',
  demon_killed_by_slayer: 'The Slayer killed the Demon',
  final_two: 'Only two players are left',
  saint_executed: 'The Saint was executed',
  mayor_win: 'The Mayor survived to the final three',
  other: 'Other',
};

/** The suggested result (never automatic), and ending the game. */
export function EndGamePanel({ view, act }: { view: StView; act: Act }) {
  const { end } = view;
  // Kept here so a changed suggestion (which resets the form) never loses what was typed.
  const [notes, setNotes] = useState('');
  if (end.result) {
    const good = end.result.team === 'good';
    return (
      <Card className="text-center">
        <p className="font-display text-xs uppercase tracking-[0.3em] text-mist">Game over</p>
        <p className={`mt-2 font-display text-3xl ${good ? 'text-azure' : 'text-blood-bright'}`}>{good ? 'Good wins' : 'Evil wins'}</p>
        <p className="mt-1 text-mist">{REASON_LABEL[end.result.reason]}</p>
        {end.result.notes && <p className="mt-2 italic">&ldquo;{end.result.notes}&rdquo;</p>}
        <NewGameButton view={view} />
        <p className="mt-2 text-sm text-mist">Same group and room code. You can change the number of players.</p>
      </Card>
    );
  }
  return <EndForm key={JSON.stringify(end.suggestion)} view={view} act={act} notes={notes} setNotes={setNotes} />;
}

function EndForm({ view, act, notes, setNotes }: { view: StView; act: Act; notes: string; setNotes: (n: string) => void }) {
  const confirm = useConfirm();
  const { suggestion, mayorHint } = view.end;
  const [open, setOpen] = useState(false);
  const [team, setTeam] = useState<'good' | 'evil'>(suggestion?.team ?? 'good');
  const [reason, setReason] = useState<WinReason>(suggestion?.reason ?? 'other');
  const end = async () => {
    if (!(await confirm(`End the game: ${team === 'good' ? 'Good' : 'Evil'} wins?`))) return;
    act(() => api(`/api/games/${view.game.id}/st/end`, { method: 'POST', body: { winningTeam: team, winReason: reason, notes: notes.trim() || null } }));
  };
  return (
    <Card className={suggestion ? 'border-gold/70' : ''}>
      {suggestion && (
        <p className="text-lg">
          <span className={suggestion.team === 'good' ? 'text-azure' : 'text-blood-bright'}>{suggestion.team === 'good' ? 'Good wins' : 'Evil wins'}</span>
          : {REASON_LABEL[suggestion.reason].toLowerCase()}. End the game?
        </p>
      )}
      {!suggestion && mayorHint && <p className="text-lg">If the day ends with no execution, good wins (Mayor).</p>}
      {!suggestion && !open && (
        <button className="min-h-12 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline" onClick={() => setOpen(true)}>
          End the game…
        </button>
      )}
      {(suggestion || open) && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[auto_1fr]">
          <div role="group" aria-label="Winning team" className="flex overflow-hidden rounded-lg border border-gold/30">
            {(['good', 'evil'] as const).map(t => (
              <button key={t} aria-pressed={team === t} onClick={() => setTeam(t)}
                className={`min-h-12 px-4 font-display ${team === t ? (t === 'good' ? 'bg-azure/30' : 'bg-blood/50') : 'text-mist'}`}>
                {t === 'good' ? 'Good' : 'Evil'}
              </button>
            ))}
          </div>
          <Select aria-label="Why" value={reason} onChange={e => setReason(e.target.value as WinReason)}>
            {WIN_REASONS.map(r => <option key={r} value={r}>{REASON_LABEL[r]}</option>)}
          </Select>
          <Input className="sm:col-span-2" placeholder="Notes (optional)" value={notes} onChange={e => setNotes(e.target.value)} maxLength={1000} />
          <Button className="sm:col-span-2" onClick={end}>End game</Button>
        </div>
      )}
    </Card>
  );
}

/** Back to the create screen for the same group; the new game keeps this room code. */
function NewGameButton({ view }: { view: StView }) {
  const router = useRouter();
  const { id, playerCount, roomCode } = view.game;
  return (
    <Button className="mt-5" onClick={() => router.push(`/st?after=${id}&players=${playerCount}&code=${roomCode}`)}>
      New game
    </Button>
  );
}
