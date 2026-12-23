'use client';

import { Button, Sigil } from '@/components/ui';
import { phaseLabel } from './phase';
import { CHIP } from './TableSheet';

/**
 * The one screen every phone shows between private moments. "Waiting" and "Tap to reveal"
 * share this exact layout, so a glance at someone's phone tells you nothing about their role.
 */
export function SharedScreen({
  name, onReveal, busy, life, phase, timer, onTable, onNotes, onCharacters, onNominations, onChat, chatAlert = false,
  onTravellers, travellersAlert = false, onTravellerAction,
  onStoryteller, storytellerAlert = false,
}: {
  name: string;
  /** "N2", "D3": public, so every phone shows the same. */
  phase?: string | null;
  onReveal?: () => void;
  busy?: boolean;
  /** Death is public, so a dead player's phone says so (and whether their ghost vote is used). */
  life?: { dead: boolean; ghostVoteUsed: boolean } | null;
  /** The day timer as text ("4:32", "Time's up"); public, so the same on every phone. */
  timer?: string | null;
  /** Open the table and the notes. Only offered while waiting, never beside "Tap to reveal". */
  onTable?: () => void;
  onNotes?: () => void;
  /** The script's characters and what they do. */
  onCharacters?: () => void;
  /** What the Travellers at the table do; lit up when one is new to this phone. */
  onTravellers?: () => void;
  onTravellerAction?: () => void;
  travellersAlert?: boolean;
  /** Online games, by day: every phone gets it, so it gives nothing away. */
  onNominations?: () => void;
  /** Online games: the town square and private chats. */
  onChat?: () => void;
  /** A private message waits: the Chat button lights up. */
  chatAlert?: boolean;
  onStoryteller?: () => void;
  storytellerAlert?: boolean;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-between pb-[6dvh] text-center">
      <div className="relative">
        <p className="sky-ink min-h-6 font-display text-sm uppercase tracking-[0.3em] text-gold">{phaseLabel(phase)}</p>
        <p className="sky-ink font-display text-sm uppercase tracking-[0.25em] text-mist">{name}</p>
        <p className="sky-ink mt-1 min-h-6 text-sm text-blood-bright">
          {life?.dead ? `You are dead · ghost vote ${life.ghostVoteUsed ? 'used' : 'ready'}` : ''}
        </p>
        {/* Hangs below the name without taking room, so nothing moves when the timer starts or stops. */}
        {timer != null && (
          <p className="absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded-full bg-ink/85 px-5 py-0.5 text-2xl font-bold tabular-nums text-parchment">
            {timer}
          </p>
        )}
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
        ) : onTable || onNotes ? (
          <div className="flex min-h-16 flex-wrap items-center justify-center gap-3">
            {onTable && <button type="button" className={CHIP} onClick={onTable}>Table</button>}
            {onNotes && <button type="button" className={CHIP} onClick={onNotes}>Notes</button>}
            {onCharacters && <button type="button" className={CHIP} onClick={onCharacters}>Characters</button>}
            {onTravellers && (
              <button type="button" onClick={onTravellers} aria-label={travellersAlert ? 'Travellers, someone new' : 'Travellers'}
                className={travellersAlert ? `${CHIP} relative !border-gold !bg-blood/80 shadow-[0_0_16px_rgba(212,175,55,0.85)]` : CHIP}>
                Travellers
                {travellersAlert && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-gold" aria-hidden />}
              </button>
            )}
            {onChat && (
              <button type="button" onClick={onChat} aria-label={chatAlert ? 'Chat, new private message' : 'Chat'}
                className={chatAlert ? `${CHIP} relative !border-gold !bg-blood/80 shadow-[0_0_16px_rgba(212,175,55,0.85)]` : CHIP}>
                Chat
                {chatAlert && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-gold" aria-hidden />}
              </button>
            )}
            {onNominations && <button type="button" className={CHIP} onClick={onNominations}>Nominations</button>}
            {onTravellerAction && <button type="button" className={CHIP} onClick={onTravellerAction}>Traveller action</button>}
          </div>
        ) : (
          <div className="min-h-16" aria-hidden />
        )}
        {onStoryteller && (
          <button type="button" onClick={onStoryteller} aria-label={storytellerAlert ? 'Storyteller, new private message' : 'Storyteller'}
            className={storytellerAlert ? `${CHIP} mt-2 !border-gold !bg-blood/80` : `${CHIP} mt-2`}>
            Storyteller
          </button>
        )}
      </div>
    </div>
  );
}
