'use client';

import { useState } from 'react';
import { Button, Input } from '@/components/ui';
import type { PromptView } from '@/server/nightPhone';

export type { PromptView };

const HINT = ['', 'Tap one player.', 'Tap two players.', 'Tap three players.'] as const;

const choiceClass = (on: boolean) =>
  `flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left text-lg transition
                  ${on ? 'border-gold bg-blood/40 shadow-[0_0_18px_-6px_rgb(201_162_39/0.8)]' : 'border-gold/20 bg-dusk/50'}`;
const Dot = ({ on }: { on: boolean }) => <span aria-hidden className={`h-5 w-5 rounded-full border ${on ? 'border-gold bg-gold' : 'border-gold/40'}`} />;

/** Whether the prompt lets this player be chosen. The server checks it again. */
function canPick(prompt: PromptView, p: PromptView['players'][number]): boolean {
  return (prompt.allowSelf || !p.isYou)
    && (prompt.targets === 'any' || p.alive === (prompt.targets === 'alive'))
    && !prompt.notSeatIds.includes(p.seatId);
}

/**
 * The night prompt. Real forms and the decoy share this exact layout: a heading, the circle
 * of players, and Confirm. Every player is listed, those who can't be chosen greyed out. Some
 * characters may answer "nobody", or name a character (with a player, or instead of one).
 * Nothing about past choices is ever shown.
 */
export function PromptPicker({ prompt, onSubmit, busy }: {
  prompt: PromptView; onSubmit: (seatIds: string[], characterId: string | null) => void; busy: boolean;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [character, setCharacter] = useState<string | null>(null);
  const [nobody, setNobody] = useState(false);
  const [search, setSearch] = useState('');
  const characters = (prompt.characters ?? []).filter(c => c.name.toLowerCase().includes(search.trim().toLowerCase()));
  const ready = nobody || (picked.length === prompt.count && (!prompt.chooseCharacter || character !== null));
  const hint = [HINT[prompt.count], prompt.chooseCharacter ? 'Choose a character.' : '', prompt.optional ? 'Or choose nobody.' : ''].filter(Boolean).join(' ');

  function chooseNobody() {
    setNobody(on => !on);
    setPicked([]);
    setCharacter(null);
  }

  function chooseCharacter(id: string) {
    setNobody(false);
    setCharacter(c => (c === id ? null : id));
  }

  function toggle(seatId: string) {
    setNobody(false);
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
        <p className="mt-1 text-mist">{hint}</p>
      </header>

      {prompt.optional && (
        <button type="button" onClick={chooseNobody} disabled={busy} aria-pressed={nobody} className={`mb-4 ${choiceClass(nobody)} disabled:opacity-30`}>
          <span className="flex-1">Nobody</span>
          <Dot on={nobody} />
        </button>
      )}

      {prompt.count > 0 && <ul className={`flex flex-col gap-2 ${prompt.chooseCharacter ? 'pb-6' : 'pb-28'}`} aria-label="Players">
        {prompt.players.map(p => {
          const disabled = !canPick(prompt, p);
          const on = picked.includes(p.seatId);
          return (
            <li key={p.seatId}>
              <button
                type="button"
                onClick={() => toggle(p.seatId)}
                disabled={disabled || busy}
                aria-pressed={on}
                className={`${choiceClass(on)}
                  ${p.alive ? '' : 'opacity-60'} disabled:opacity-30`}
              >
                <span className="w-7 text-center font-display text-gold">{p.seatNumber}</span>
                <span className="flex-1 truncate">
                  {p.displayName}
                  {p.isYou && <span className="text-mist"> (you)</span>}
                </span>
                {!p.alive && <span className="text-mist" aria-label="dead">†</span>}
                <Dot on={on} />
              </button>
            </li>
          );
        })}
      </ul>}

      {prompt.chooseCharacter && (
        <section className="flex flex-col gap-2 pb-28">
          <Input type="search" aria-label="Find a character" placeholder="Find a character" autoComplete="off" value={search} onChange={e => setSearch(e.target.value)} />
          <ul className="flex flex-col gap-2" aria-label="Characters">
            {characters.map(c => (
              <li key={c.id}>
                <button type="button" onClick={() => chooseCharacter(c.id)} disabled={busy} aria-pressed={character === c.id}
                  className={`${choiceClass(character === c.id)} disabled:opacity-30`}>
                  <span className="flex-1 truncate">{c.name}</span>
                  <Dot on={character === c.id} />
                </button>
              </li>
            ))}
          </ul>
          {characters.length === 0 && <p className="text-center text-mist">No character with that name.</p>}
        </section>
      )}

      <div className="fixed inset-x-0 bottom-0 bg-gradient-to-t from-ink via-ink/95 to-transparent px-4 pt-6 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-md">
          <Button onClick={() => onSubmit(picked, character)} disabled={!ready || busy} className="min-h-16 text-lg">
            Confirm
          </Button>
        </div>
      </div>
    </div>
  );
}
