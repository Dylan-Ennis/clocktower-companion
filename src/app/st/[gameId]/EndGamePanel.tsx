'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Input } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { outcomesForScript, type WinReason, type WinSuggestion } from '@/lib/rules/day';
import { api } from '@/lib/client/api';
import type { StView } from './types';

type Act = (fn: () => Promise<unknown>) => Promise<void>;

const REASON_LABEL: Record<WinReason, string> = {
  demon_executed: 'The Demon was executed',
  demon_killed_by_slayer: 'A day shot killed the Demon',
  mayor_win: 'Three players left and no execution',
  final_two_by_kill: "Two players left after the Demon's kill",
  final_two_by_execution: 'Two players left after an execution',
  final_two: 'Only two players are left',
  saint_executed: 'An execution gave evil the win',
  mastermind_good_executed: 'A good player was executed on the extra day',
  mastermind_evil_executed: 'An evil player was executed on the extra day',
  mastermind_no_execution: 'No one was executed on the extra day',
  other: 'Another way',
};

const teamWins = (team: 'good' | 'evil') => (team === 'good' ? 'Good wins' : 'Evil wins');
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** The suggested result (never automatic), and ending the game. */
export function EndGamePanel({ view, act }: { view: StView; act: Act }) {
  const { end } = view;
  const shooter = view.characters.find(c => moduleOrNull(c.id)?.dayShot)?.name;
  const finalThree = view.characters.find(c => moduleOrNull(c.id)?.finalThreeWin)?.name;
  const losesIfExecuted = view.characters.find(c => moduleOrNull(c.id)?.loseIfExecuted)?.name;
  const labels: Record<WinReason, string> = {
    ...REASON_LABEL,
    demon_killed_by_slayer: shooter ? `The ${shooter} killed the Demon` : REASON_LABEL.demon_killed_by_slayer,
    mayor_win: finalThree ? `The ${finalThree}, three players left and no execution` : REASON_LABEL.mayor_win,
    saint_executed: losesIfExecuted ? `The ${losesIfExecuted} was executed` : REASON_LABEL.saint_executed,
  };
  // Kept here so a changed suggestion (which resets the form) never loses what was typed.
  const [notes, setNotes] = useState('');
  if (end.result) {
    const good = end.result.team === 'good';
    return (
      <Card className="text-center">
        <p className="font-display text-xs uppercase tracking-[0.3em] text-mist">Game over</p>
        <p className={`mt-2 font-display text-3xl ${good ? 'text-azure' : 'text-blood-bright'}`}>{good ? 'Good wins' : 'Evil wins'}</p>
        <p className="mt-1 text-mist">{labels[end.result.reason]}</p>
        {end.result.notes && <p className="mt-2 italic">&ldquo;{end.result.notes}&rdquo;</p>}
        <NewGameButton view={view} />
        <p className="mt-2 text-sm text-mist">Same group and room code. You can change the number of players.</p>
      </Card>
    );
  }
  return <EndForm key={JSON.stringify(end.suggestion)} view={view} act={act} notes={notes} setNotes={setNotes}
    labels={labels} finalThree={finalThree} />;
}

function EndForm({ view, act, notes, setNotes, labels, finalThree }: {
  view: StView; act: Act; notes: string; setNotes: (n: string) => void; labels: Record<WinReason, string>; finalThree?: string;
}) {
  const confirm = useConfirm();
  const { suggestion, mayorHint } = view.end;
  const outcomes = outcomesForScript(view.characters);
  // Distinguish the generic two-player ending from the two more specific ways to reach it.
  const pickLabel = (reason: WinReason) => reason === 'final_two' ? 'Two players left another way' : labels[reason];
  const [open, setOpen] = useState(false);
  // The app's suggestion is chosen to begin with; with no suggestion, the Storyteller chooses.
  const [choice, setChoice] = useState<WinSuggestion | null>(suggestion);
  const endWith = async (o: WinSuggestion) => {
    if (!(await confirm(`End the game: ${teamWins(o.team)}?`))) return;
    act(() => api(`/api/games/${view.game.id}/st/end`, { method: 'POST', body: { winningTeam: o.team, winReason: o.reason, notes: notes.trim() || null } }));
  };
  return (
    <Card className={suggestion ? 'border-gold/70' : ''}>
      {suggestion?.reason === 'mastermind_no_execution' ? (
        <p className="text-lg text-azure">If you end the day with no execution, good wins.</p>
      ) : suggestion && (
        <p className="text-lg">
          <span className={suggestion.team === 'good' ? 'text-azure' : 'text-blood-bright'}>{teamWins(suggestion.team)}</span>
          : {lowerFirst(labels[suggestion.reason])}. End the game?
        </p>
      )}
      {!suggestion && mayorHint && (
        <>
          <p className="text-lg">{finalThree ? `Three players are alive and the ${finalThree} is one of them. ` : ''}If the day ends with no execution, good wins.</p>
          <Button className="mt-3" onClick={() => endWith({ team: 'good', reason: 'mayor_win' })}>No execution today: Good wins{finalThree && ` (${finalThree})`}</Button>
        </>
      )}
      {!suggestion && !open && (
        <Button variant="ghost" className={mayorHint ? 'mt-3' : ''} onClick={() => setOpen(true)}>End the game</Button>
      )}
      {(suggestion || open) && (
        <div className="mt-3 grid gap-3">
          {/* Every way a game can end, so the result is one tap whatever the app worked out. */}
          <div role="radiogroup" aria-label="How the game ended" className="grid gap-4 sm:grid-cols-2">
            {(['good', 'evil'] as const).map(team => (
              <div key={team} className="flex flex-col gap-2">
                <p aria-hidden className={`font-display text-sm uppercase tracking-[0.2em] ${team === 'good' ? 'text-azure' : 'text-blood-bright'}`}>{teamWins(team)}</p>
                {outcomes.filter(o => o.team === team).map(o => {
                  const on = choice?.team === o.team && choice.reason === o.reason;
                  return (
                    <button key={o.reason} type="button" role="radio" aria-checked={on}
                      aria-label={`${teamWins(team)}: ${lowerFirst(pickLabel(o.reason))}`} onClick={() => setChoice(o)}
                      className={`min-h-12 rounded-lg border px-3 py-2 text-left ${on
                        ? (team === 'good' ? 'border-azure bg-azure/25 text-parchment' : 'border-blood-bright bg-blood/45 text-parchment')
                        : 'border-gold/25 bg-ink/40 text-mist hover:border-gold/60 hover:text-parchment'}`}>
                      {pickLabel(o.reason)}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <Input placeholder="Notes (optional)" value={notes} onChange={e => setNotes(e.target.value)} maxLength={1000} />
          <div className="flex gap-3">
            {!suggestion && <Button variant="ghost" onClick={() => setOpen(false)}>Not now</Button>}
            <Button disabled={!choice} onClick={() => choice && endWith(choice)}>End game</Button>
          </div>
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
