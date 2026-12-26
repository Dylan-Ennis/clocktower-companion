'use client';

import { useEffect, useState } from 'react';
import { Button, teamLabel, teamStyle } from '@/components/ui';
import type { Team } from '@/lib/characters';

export interface RevealCard {
  kind: 'role' | 'role_reminder';
  characterName: string;
  team: Team;
  abilityText: string;
  /** The Traveller's disclosed alignment, or starting information about the evil team. */
  teamInfo?: string;
}

export const CARD_SECONDS = 10;

/** Counts a view-once card down (10 seconds by default), then calls onDone. Returns the seconds left. */
export function useCardTimer(onDone: () => void, seconds: number | null = CARD_SECONDS): number {
  const [left, setLeft] = useState(seconds ?? 0);
  useEffect(() => {
    if (seconds === null) return;
    const started = Date.now();
    const id = window.setInterval(() => {
      const remaining = seconds - Math.floor((Date.now() - started) / 1000);
      setLeft(Math.max(0, remaining));
      if (remaining <= 0) {
        window.clearInterval(id);
        onDone();
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [onDone, seconds]);
  return left;
}

/** Shows a role once for 10 seconds (20 with team info), or until "Got it", then calls onDone so the parent forgets it. */
export function RoleCard({ card, onDone }: { card: RevealCard; onDone: () => void }) {
  const seconds = card.teamInfo ? 2 * CARD_SECONDS : CARD_SECONDS;
  const left = useCardTimer(onDone, seconds);

  const evil = card.team === 'minion' || card.team === 'demon';
  const goodTraveller = card.team === 'traveller' && card.teamInfo === 'You are Good.';
  const teamInfoStyle = goodTraveller ? 'border-emerald-400/60 bg-emerald-900/30' : 'border-blood-bright/40 bg-blood/20';
  return (
    <div className="rise flex flex-1 flex-col items-center justify-between pb-[6dvh] text-center">
      <p className="sky-ink font-display text-sm uppercase tracking-[0.25em] text-mist">
        {card.kind === 'role' ? 'You are' : 'A reminder: you are'}
      </p>
      <div className="mb-[5dvh] flex w-full flex-col items-center">
        <div className={`flex min-h-44 w-max min-w-[min(11rem,100%)] max-w-full items-center justify-center rounded-[5.5rem] border-2 px-6 py-8 ${evil ? 'border-blood-bright/80 shadow-[0_0_50px_-8px_rgb(179_38_30/0.9)]' : 'border-azure/80 shadow-[0_0_50px_-8px_rgb(74_127_181/0.8)]'} bg-gradient-to-b from-parchment/95 to-parchment/80`}>
          <span className="min-w-0 font-display text-2xl font-bold leading-tight text-ink [overflow-wrap:anywhere]">{card.characterName}</span>
        </div>
        <p className={`sky-pill mt-4 font-display text-sm uppercase tracking-[0.25em] ${teamStyle[card.team]}`}>{teamLabel[card.team]}</p>
        <p className="mt-4 max-w-xs text-lg text-parchment/90">{card.abilityText}</p>
        {card.teamInfo && (
          <p className={`mt-4 max-w-xs whitespace-pre-line rounded-lg border px-3 py-2 text-lg text-parchment ${teamInfoStyle}`}>
            {card.teamInfo}
          </p>
        )}
      </div>
      <div className="w-full">
        <div className="mb-3 h-1 w-full overflow-hidden rounded-full bg-dusk">
          <div className="h-full bg-gold transition-[width] duration-300 ease-linear" style={{ width: `${(left / seconds) * 100}%` }} />
        </div>
        <Button variant="ghost" onClick={onDone} className="min-h-16 text-lg">
          Got it ({left})
        </Button>
        <p className="mt-2 text-sm text-mist">You won&apos;t see this again. Remember it.</p>
      </div>
    </div>
  );
}
