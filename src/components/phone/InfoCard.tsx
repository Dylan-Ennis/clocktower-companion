'use client';

import { Button } from '@/components/ui';
import { CARD_SECONDS, useCardTimer } from './RoleCard';

export interface InfoCardData {
  kind: 'info' | 'nothing';
  text: string;
}

/**
 * A dawn card: the player's info, or "Nothing new for you tonight". Both share this layout and
 * heading, so the two look alike until read. Shown once for 10 seconds (or until "Got it").
 */
export function InfoCard({ card, onDone }: { card: InfoCardData; onDone: () => void }) {
  const left = useCardTimer(onDone);
  return (
    <div className="rise flex flex-1 flex-col items-center justify-between text-center">
      <p className="font-display text-sm uppercase tracking-[0.25em] text-mist">At dawn</p>
      <div className="w-full rounded-2xl border border-gold/50 bg-gradient-to-b from-parchment/95 to-parchment/85 px-6 py-10 shadow-[0_0_50px_-12px_rgb(201_162_39/0.7)]">
        <p className="whitespace-pre-line font-body text-2xl leading-snug text-ink">{card.text}</p>
      </div>
      <div className="w-full">
        <div className="mb-3 h-1 w-full overflow-hidden rounded-full bg-dusk">
          <div className="h-full bg-gold transition-[width] duration-300 ease-linear" style={{ width: `${(left / CARD_SECONDS) * 100}%` }} />
        </div>
        <Button variant="ghost" onClick={onDone} className="min-h-16 text-lg">
          Got it ({left})
        </Button>
        <p className="mt-2 text-sm text-mist">You won&apos;t see this again. Remember it.</p>
      </div>
    </div>
  );
}
