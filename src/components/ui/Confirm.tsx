'use client';

import { createContext, useCallback, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { Button } from './index';

type Confirm = (message: string, okLabel?: string) => Promise<boolean>;
interface Ask { message: string; okLabel: string; resolve: (ok: boolean) => void }

const ConfirmContext = createContext<Confirm | null>(null);

/** `await confirm('Start the game?')`: an in-page "Are you sure?" box instead of the browser's pop-up. */
export function useConfirm(): Confirm {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm needs <ConfirmProvider> above it');
  return confirm;
}

/** Renders the one confirmation box for the whole app (in the root layout). */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const titleId = useId();

  const confirm = useCallback<Confirm>(
    (message, okLabel = 'Yes') => new Promise<boolean>(resolve => setAsk({ message, okLabel, resolve })),
    [],
  );
  const close = useCallback((ok: boolean) => {
    ask?.resolve(ok);
    setAsk(null);
  }, [ask]);

  useEffect(() => {
    if (!ask) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ask, close]);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {ask && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center" onClick={() => close(false)}>
          <div role="alertdialog" aria-modal="true" aria-labelledby={titleId} onClick={e => e.stopPropagation()}
            className="rise w-full max-w-md rounded-2xl border border-gold/40 bg-night p-5 shadow-[0_10px_40px_-12px_rgb(0_0_0/0.9)]">
            <p id={titleId} className="text-lg text-parchment">{ask.message}</p>
            <div className="mt-5 flex gap-3">
              <Button variant="ghost" onClick={() => close(false)}>Cancel</Button>
              <Button autoFocus onClick={() => close(true)}>{ask.okLabel}</Button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}
