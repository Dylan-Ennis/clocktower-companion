'use client';

import { Button } from '@/components/ui';
import { CARD_SECONDS, useCardTimer } from './RoleCard';

/** 10 seconds, plus 2 seconds a line past three, up to 40. */
export function secondsFor(text: string): number {
  const lines = text.split('\n').filter(Boolean).length;
  return Math.min(40, CARD_SECONDS + Math.max(0, lines - 3) * 2);
}

export interface InfoCardData {
  kind: 'info' | 'nothing';
  text: string;
  grimoire?: true;
}

/**
 * A dawn card: the player's info, or "Nothing new for you tonight". Both share this layout and
 * heading, so the two look alike until read. Shown once for 10 seconds (or until "Got it").
 */
export function InfoCard({ card, onDone }: { card: InfoCardData; onDone: () => void }) {
  // The Spy can study the grimoire until they finish. Closing it still consumes the card.
  const seconds = card.grimoire ? null : secondsFor(card.text);
  const left = useCardTimer(onDone, seconds);
  const long = card.text.split('\n').filter(Boolean).length > 3;
  return (
    <div className="rise flex flex-1 flex-col items-center justify-between pb-[6dvh] text-center">
      <p className="sky-ink font-display text-sm uppercase tracking-[0.25em] text-mist">At dawn</p>
      <div className={`mb-[5dvh] w-full rounded-2xl border border-gold/50 bg-gradient-to-b from-parchment/95 to-parchment/85 shadow-[0_0_50px_-12px_rgb(201_162_39/0.7)] ${long ? 'px-4 py-4' : 'px-6 py-10'}`}>
        <p className={`whitespace-pre-line font-body text-ink ${long ? 'text-left text-base leading-relaxed' : 'text-2xl leading-snug'}`}>{card.text}</p>
      </div>
      <div className="w-full">
        {seconds !== null && <div className="mb-3 h-1 w-full overflow-hidden rounded-full bg-dusk">
          <div className="h-full bg-gold transition-[width] duration-300 ease-linear" style={{ width: `${(left / seconds) * 100}%` }} />
        </div>}
        <Button variant="ghost" onClick={onDone} className="min-h-16 text-lg">
          Got it{seconds !== null && ` (${left})`}
        </Button>
        <p className="mt-2 text-sm text-mist">You won&apos;t see this again. Remember it.</p>
      </div>
    </div>
  );
}
