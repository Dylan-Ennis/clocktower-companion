'use client';

import { teamStyle } from '@/components/ui';
import { getScript } from '@/lib/characters';
import { scriptSheet } from '@/lib/characters/sheet';
import { CHIP, SheetHeader } from './TableSheet';

// Player references hosted by the Birmingham Clocktower group.
const PDF_DIRECTORY = 'https://img1.wsimg.com/blobby/go/6e24f0b1-27e8-4247-8677-8dc20ee179f9';
const SCRIPT_PDFS = new Map([
  ['trouble-brewing', `${PDF_DIRECTORY}/Trouble%20is%20Brewing%20script%20only-bf3ceab.pdf`],
  ['bad-moon-rising', `${PDF_DIRECTORY}/Bad%20Moon%20Rising%20script%20only.pdf`],
  ['sects-and-violets', `${PDF_DIRECTORY}/Sects%20%26%20Violets%20script%20only.pdf`],
]);

/**
 * Every character on this game's script, so anyone can check what a claimed role does. The whole
 * script, like a printed script sheet: it never shows which characters are actually in play.
 */
export function CharacterSheet({ phase, scriptId, onBack }: { phase: string | null; scriptId: string; onBack: () => void }) {
  const groups = scriptSheet(scriptId);
  const { name: scriptName } = getScript(scriptId);
  const pdfUrl = SCRIPT_PDFS.get(scriptId);
  return (
    <div className="flex flex-1 flex-col items-center gap-3 pb-[6dvh]">
      <SheetHeader phase={phase} title="Characters" />
      <div className="max-h-[calc(94dvh-12rem)] w-full overflow-y-auto rounded-2xl bg-ink/80 px-4 py-3">
        {pdfUrl && (
          <a
            href={pdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open script PDF for ${scriptName} (opens in a new tab)`}
            className="mb-4 flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-gold/35 bg-dusk/60 px-3 py-2 hover:border-gold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
          >
            <span className="font-display text-base text-parchment">{scriptName}</span>
            <span className="text-sm text-gold underline underline-offset-4">Open script PDF</span>
          </a>
        )}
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
