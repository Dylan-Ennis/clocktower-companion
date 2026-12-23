'use client';

import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useState } from 'react';
import { Input } from '@/components/ui';
import { CUSTOM_SCRIPT_ID, getScript } from '@/lib/characters';
import { roleIconUrl, travellerIconUrl } from '@/lib/characters/roleIcons';
import { scriptSheet, type SheetTeam } from '@/lib/characters/sheet';
import { travellersFor } from '@/lib/characters/travellers';
import { CHIP, SheetHeader } from './TableSheet';

const ScriptPdfViewer = dynamic(() => import('./ScriptPdfViewer').then(module => module.ScriptPdfViewer), {
  ssr: false,
  loading: () => <p role="status" className="grid flex-1 place-items-center text-parchment/80">Loading script PDF…</p>,
});

// Player references hosted by the Birmingham Clocktower group.
const PDF_DIRECTORY = 'https://img1.wsimg.com/blobby/go/6e24f0b1-27e8-4247-8677-8dc20ee179f9';
const SCRIPT_PDFS = new Map([
  ['trouble-brewing', `${PDF_DIRECTORY}/Trouble%20is%20Brewing%20script%20only-bf3ceab.pdf`],
  ['bad-moon-rising', `${PDF_DIRECTORY}/Bad%20Moon%20Rising%20script%20only.pdf`],
  ['sects-and-violets', `${PDF_DIRECTORY}/Sects%20%26%20Violets%20script%20only.pdf`],
]);

const GROUP_ACCENT: Record<SheetTeam | 'traveller', string> = {
  townsfolk: 'bg-sky-300',
  outsider: 'bg-violet-300',
  minion: 'bg-orange-300',
  demon: 'bg-rose-400',
  traveller: 'bg-fuchsia-300',
};

const ROLE_CARD = 'flex items-start gap-3 rounded-xl border border-parchment/10 bg-dusk px-3 py-2 text-parchment';
const VIEW_BUTTON = 'min-h-10 rounded-lg px-2 py-1 text-base font-semibold leading-tight text-mist hover:text-parchment aria-pressed:bg-parchment aria-pressed:text-ink';

/** Role index and original reference sheet for the game's script. */
export function CharacterSheet({ phase, scriptId, customRoleIds, onBack }: {
  phase: string | null; scriptId: string; customRoleIds?: readonly string[]; onBack: () => void;
}) {
  const { name: scriptName } = getScript(scriptId);
  const pdfUrl = SCRIPT_PDFS.get(scriptId);
  const [showPdf, setShowPdf] = useState(false);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const travellers = travellersFor(scriptId, customRoleIds).filter(role => scriptId === CUSTOM_SCRIPT_ID || role.scriptId === scriptId);
  const groups = [
    ...scriptSheet(scriptId, customRoleIds),
    { team: 'traveller' as const, label: 'Travellers', characters: travellers },
  ].map(group => ({
    ...group,
    characters: group.characters.filter(role => role.name.toLowerCase().includes(query)),
  })).filter(group => group.characters.length > 0);

  return (
    <div className="flex h-[calc(100dvh_-_max(1.5rem,env(safe-area-inset-top))_-_max(1.5rem,env(safe-area-inset-bottom)))] min-h-[21rem] flex-col items-center gap-3">
      <SheetHeader phase={phase} title="Characters" />
      <header className="w-full shrink-0 space-y-3 rounded-2xl border border-gold/25 bg-night/95 px-3 py-3 shadow-lg">
        <h2 className="px-1 text-base font-bold leading-snug text-parchment">{scriptName}</h2>
        {pdfUrl && (
          <div role="group" aria-label="Character reference view" className="grid grid-cols-2 gap-1 rounded-xl bg-ink/70 p-1">
            <button type="button" aria-pressed={!showPdf} onClick={() => setShowPdf(false)} className={VIEW_BUTTON}>
              Roles
            </button>
            <button type="button" aria-pressed={showPdf} onClick={() => setShowPdf(true)} className={VIEW_BUTTON}>
              Script PDF
            </button>
          </div>
        )}
        {!showPdf && (
          <Input type="search" aria-label="Find a role" placeholder="Find a role" autoComplete="off"
            value={search} onChange={event => setSearch(event.target.value)} />
        )}
      </header>

      {showPdf && pdfUrl ? (
        <ScriptPdfViewer key={pdfUrl} url={pdfUrl} scriptName={scriptName} />
      ) : (
        <div className="min-h-0 w-full flex-1 space-y-4 overflow-y-auto overscroll-contain px-0.5 pb-1">
          {groups.map(group => (
            <section key={group.team} aria-label={group.label} className="rounded-2xl border border-gold/20 bg-night/90 p-3">
              <h3 className="mb-3 flex items-center gap-2 px-1 text-xs uppercase tracking-[0.16em] text-parchment/90">
                <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${GROUP_ACCENT[group.team]}`} />
                {group.label}
              </h3>
              <ul className="flex flex-col gap-2.5">
                {group.characters.map(role => {
                  const iconUrl = group.team === 'traveller'
                    ? travellerIconUrl('scriptId' in role ? role.scriptId : scriptId, role.id)
                    : roleIconUrl(scriptId, role.id);
                  return (
                    <li key={role.id} className={ROLE_CARD}>
                      {iconUrl && (
                        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-ink/55">
                          <Image src={iconUrl} unoptimized width={32} height={32} alt="" referrerPolicy="no-referrer" />
                        </span>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <h4 className="text-lg font-semibold leading-tight [overflow-wrap:anywhere]">{role.name}</h4>
                        <p className="text-base leading-snug text-parchment/90">{role.ability}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {groups.length === 0 && <p className="rounded-xl bg-night/90 p-4 text-center text-mist">No roles found.</p>}
        </div>
      )}
      <button type="button" className={`${CHIP} shrink-0`} onClick={onBack}>Back</button>
    </div>
  );
}
