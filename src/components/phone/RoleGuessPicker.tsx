'use client';

import Image from 'next/image';
import { useEffect, useId, useRef, useState } from 'react';
import { Button, Input, teamStyle } from '@/components/ui';
import { roleIconUrl } from '@/lib/characters/roleIcons';
import type { SheetGroup } from '@/lib/characters/sheet';

export function RoleGuessPicker({ scriptId, groups, playerName, currentGuess, onSelect, onDismiss }: {
  scriptId: string;
  groups: SheetGroup[];
  playerName: string;
  currentGuess: string | undefined;
  onSelect: (roleId: string | null) => void;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // A touch double-tap opens this dialog on pointerup. Some browsers then
  // retarget that same tap's synthetic click to the button under the finger.
  const pressedHere = useRef(false);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const results = groups.map(group => ({
    ...group,
    characters: group.characters.filter(role => role.name.toLowerCase().includes(query)),
  })).filter(group => group.characters.length > 0);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function dismiss() {
    dialog.current?.close();
    onDismiss();
  }

  function choose(roleId: string | null) {
    dialog.current?.close();
    onSelect(roleId);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onPointerDownCapture={()=>{pressedHere.current=true;}}
      onPointerCancelCapture={()=>{pressedHere.current=false;}}
      onClickCapture={event=>{
        if (event.detail>0 && !pressedHere.current) {event.preventDefault();event.stopPropagation();}
        pressedHere.current=false;
      }}
      onCancel={event => { event.preventDefault(); dismiss(); }}
      className="fixed inset-x-0 bottom-0 top-auto mx-auto mb-0 w-full max-w-md overflow-hidden rounded-t-3xl border border-gold/35 bg-night p-0 text-parchment shadow-xl backdrop:bg-black/70 sm:inset-y-0 sm:my-auto sm:h-fit sm:rounded-2xl"
    >
      <div className="flex max-h-[85dvh] flex-col">
        <header className="shrink-0 space-y-3 px-4 pb-3 pt-4">
          <div className="flex items-center justify-between gap-3">
            <h2 id={titleId} className="text-xl leading-tight">Guess {playerName}’s role</h2>
            <Button variant="quiet" block={false} className="shrink-0 px-3" onClick={dismiss}>Close</Button>
          </div>
          <Input type="search" aria-label="Find a role" placeholder="Find a role" autoComplete="off"
            value={search} onChange={event => setSearch(event.target.value)} />
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-4">
          {results.map(group => (
            <section key={group.team}>
              <h3 className={`mb-2 font-display text-xs uppercase tracking-[0.2em] ${teamStyle[group.team]}`}>{group.label}</h3>
              <ul className="grid grid-cols-2 gap-2">
                {group.characters.map(role => {
                  const icon = roleIconUrl(scriptId, role.id);
                  return (
                    <li key={role.id}>
                      <button type="button" aria-pressed={role.id === currentGuess} onClick={() => choose(role.id)}
                        className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-gold/20 bg-dusk/60 px-2 py-2 text-left text-sm font-semibold leading-tight hover:border-gold/60 focus-visible:outline-2 focus-visible:outline-gold aria-pressed:border-gold aria-pressed:bg-gold/15">
                        {icon && <Image src={icon} unoptimized width={30} height={30} alt="" className="shrink-0" />}
                        <span className="min-w-0">{role.name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {results.length === 0 && <p className="py-6 text-center text-mist">No roles match.</p>}
        </div>
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-gold/20 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
          <Image src="/role-icons/ccc-parchment.png" unoptimized width={1058} height={397}
            className="h-auto w-24" alt="Blood on the Clocktower Community Created Content" />
          {currentGuess && <Button variant="ghost" block={false} className="ml-auto" onClick={() => choose(null)}>Clear guess</Button>}
        </footer>
      </div>
    </dialog>
  );
}
