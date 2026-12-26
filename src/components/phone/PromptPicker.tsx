'use client';

import { useState } from 'react';
import { Button, Input } from '@/components/ui';
import { mayChoose } from '@/lib/rules/prompts';
import type { PromptView } from '@/server/nightPhone';

export type { PromptView };

const HINT = ['', 'Tap one player.', 'Tap two players.', 'Tap three players.'] as const;

const choiceClass = (on: boolean) =>
  `flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left text-lg transition
                  ${on ? 'border-gold bg-blood/40 shadow-[0_0_18px_-6px_rgb(201_162_39/0.8)]' : 'border-gold/20 bg-dusk/50'}`;
const Dot = ({ on }: { on: boolean }) => <span aria-hidden className={`h-5 w-5 rounded-full border ${on ? 'border-gold bg-gold' : 'border-gold/40'}`} />;

/** The characters whose names fit the search, and always the chosen one: what Confirm would send stays in sight. */
export function charactersToList<C extends { id: string; name: string }>(characters: C[], search: string, chosenId: string | null): C[] {
  const wanted = search.trim().toLowerCase();
  return characters.filter(c => c.id === chosenId || c.name.toLowerCase().includes(wanted));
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
  const characters = charactersToList(prompt.characters ?? [], search, character);
  const me = prompt.players.find(p => p.isYou)?.seatId ?? '';
  const available = new Set(prompt.players.filter(p => mayChoose(prompt, me, { seatId: p.seatId, aliveAtDusk: p.alive })).map(p => p.seatId));
  const selected = picked.filter(id => available.has(id));
  const ready = nobody || (selected.length === prompt.count && (!prompt.chooseCharacter || character !== null));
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
    if (selected.includes(seatId)) setPicked(selected.filter(id => id !== seatId));
    else setPicked([...selected, seatId].slice(-prompt.count));
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="rise mb-4 rounded-2xl bg-ink px-2 py-2 text-center">
        {prompt.header && <p className="font-display text-sm uppercase tracking-[0.25em] text-gold [overflow-wrap:anywhere]">{prompt.header}</p>}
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
          const disabled = !available.has(p.seatId);
          const on = selected.includes(p.seatId);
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

      <div className="fixed inset-x-0 bottom-0 bg-ink px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-md">
          <Button onClick={() => onSubmit(selected, character)} disabled={!ready || busy} className="min-h-16 text-lg">
            Confirm
          </Button>
        </div>
      </div>
    </div>
  );
}
