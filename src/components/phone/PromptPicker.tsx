'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';

export interface PromptView {
  promptId: string;
  title: string;
  header: string | null;
  count: 1 | 2;
  allowSelf: boolean;
  players: { seatId: string; displayName: string; seatNumber: number; alive: boolean; isYou: boolean }[];
}

/**
 * The night prompt. Real forms and the decoy share this exact layout: a heading, the circle
 * of players, and Confirm. Nothing about past choices is ever shown.
 */
export function PromptPicker({ prompt, onSubmit, busy }: { prompt: PromptView; onSubmit: (seatIds: string[]) => void; busy: boolean }) {
  const [picked, setPicked] = useState<string[]>([]);

  function toggle(seatId: string) {
    setPicked(p => {
      if (p.includes(seatId)) return p.filter(x => x !== seatId);
      const next = [...p, seatId];
      return next.length > prompt.count ? next.slice(next.length - prompt.count) : next;
    });
  }

  return (
    <div className="rise flex flex-1 flex-col">
      <header className="mb-4 text-center">
        <p className="min-h-6 font-display text-sm uppercase tracking-[0.25em] text-gold">{prompt.header ?? ''}</p>
        <h1 className="mt-1 text-2xl leading-snug text-parchment">{prompt.title}</h1>
        <p className="mt-1 text-mist">{prompt.count === 2 ? 'Tap two players.' : 'Tap one player.'}</p>
      </header>

      <ul className="flex flex-col gap-2 pb-28" aria-label="Players">
        {prompt.players.map(p => {
          const disabled = p.isYou && !prompt.allowSelf;
          const on = picked.includes(p.seatId);
          return (
            <li key={p.seatId}>
              <button
                type="button"
                onClick={() => toggle(p.seatId)}
                disabled={disabled || busy}
                aria-pressed={on}
                className={`flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left text-lg transition
                  ${on ? 'border-gold bg-blood/40 shadow-[0_0_18px_-6px_rgb(201_162_39/0.8)]' : 'border-gold/20 bg-dusk/50'}
                  ${p.alive ? '' : 'opacity-60'} disabled:opacity-30`}
              >
                <span className="w-7 text-center font-display text-gold">{p.seatNumber}</span>
                <span className="flex-1 truncate">
                  {p.displayName}
                  {p.isYou && <span className="text-mist"> (you)</span>}
                </span>
                {!p.alive && <span className="text-mist" aria-label="dead">†</span>}
                <span aria-hidden className={`h-5 w-5 rounded-full border ${on ? 'border-gold bg-gold' : 'border-gold/40'}`} />
              </button>
            </li>
          );
        })}
      </ul>

      <div className="fixed inset-x-0 bottom-0 bg-gradient-to-t from-ink via-ink/95 to-transparent px-4 pt-6 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-md">
          <Button onClick={() => onSubmit(picked)} disabled={picked.length !== prompt.count || busy} className="min-h-16 text-lg">
            Confirm
          </Button>
        </div>
      </div>
    </div>
  );
}
