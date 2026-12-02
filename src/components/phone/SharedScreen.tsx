'use client';

import { Button, Sigil } from '@/components/ui';

/**
 * The one screen every phone shows between private moments. "Waiting" and "Tap to reveal"
 * share this exact layout, so a glance at someone's phone tells you nothing about their role.
 */
export function SharedScreen({ name, onReveal, busy }: { name: string; onReveal?: () => void; busy?: boolean }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-between text-center">
      <p className="font-display text-sm uppercase tracking-[0.25em] text-mist">{name}</p>
      <div className="flex flex-col items-center">
        <Sigil size={150} />
        <p className="mt-8 min-h-8 text-xl text-parchment">
          {onReveal ? 'Something waits for you.' : 'Waiting for the Storyteller…'}
        </p>
      </div>
      <div className="w-full">
        {onReveal ? (
          <Button onClick={onReveal} disabled={busy} className="min-h-16 text-lg">
            Tap to reveal
          </Button>
        ) : (
          <div className="min-h-16" aria-hidden />
        )}
      </div>
    </div>
  );
}
