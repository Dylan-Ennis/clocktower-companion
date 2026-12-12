'use client';

import { teamStyle } from '@/components/ui';
import { scriptSheet } from '@/lib/characters/sheet';
import { CHIP, SheetHeader } from './TableSheet';

/**
 * Every character on this game's script, so anyone can check what a claimed role does. The whole
 * script, like a printed script sheet: it never shows which characters are actually in play.
 */
export function CharacterSheet({ phase, scriptId, onBack }: { phase: string | null; scriptId: string; onBack: () => void }) {
  const groups = scriptSheet(scriptId);
  return (
    <div className="flex flex-1 flex-col items-center gap-3 pb-[6dvh]">
      <SheetHeader phase={phase} title="Characters" />
      <div className="max-h-[calc(94dvh-12rem)] w-full overflow-y-auto rounded-2xl bg-ink/80 px-4 py-3">
        {groups.map(g => (
          <section key={g.team} className="mb-4 last:mb-0">
            <h2 className={`mb-2 font-display text-sm uppercase tracking-[0.25em] ${teamStyle[g.team]}`}>{g.label}</h2>
            <ul className="flex flex-col gap-3">
              {g.characters.map(c => (
                <li key={c.id}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-display text-lg text-parchment">{c.name}</span>
                    {c.wakes && <span className="shrink-0 text-xs text-mist">{c.wakes}</span>}
                  </div>
                  <p className="text-parchment/85">{c.ability}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="mt-auto flex min-h-16 w-full items-center justify-center">
        <button type="button" className={CHIP} onClick={onBack}>Back</button>
      </div>
    </div>
  );
}
