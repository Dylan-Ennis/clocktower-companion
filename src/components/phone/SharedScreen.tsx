'use client';

import { Button, Sigil } from '@/components/ui';
import { phaseLabel } from './phase';

/**
 * The one screen every phone shows between private moments. "Waiting" and "Tap to reveal"
 * share this exact layout, so a glance at someone's phone tells you nothing about their role.
 */
export function SharedScreen({ name, onReveal, busy, life, phase }: {
  name: string;
  /** "N2", "D3": public, so every phone shows the same. */
  phase?: string | null;
  onReveal?: () => void;
  busy?: boolean;
  /** Death is public, so a dead player's phone says so (and whether their ghost vote is used). */
  life?: { dead: boolean; ghostVoteUsed: boolean } | null;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-between pb-[6dvh] text-center">
      <div>
        <p className="sky-ink min-h-6 font-display text-sm uppercase tracking-[0.3em] text-gold">{phaseLabel(phase)}</p>
        <p className="sky-ink font-display text-sm uppercase tracking-[0.25em] text-mist">{name}</p>
        <p className="sky-ink mt-1 min-h-6 text-sm text-blood-bright">
          {life?.dead ? `You are dead · ghost vote ${life.ghostVoteUsed ? 'used' : 'ready'}` : ''}
        </p>
      </div>
      <div className="mb-[5dvh] flex flex-col items-center">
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
