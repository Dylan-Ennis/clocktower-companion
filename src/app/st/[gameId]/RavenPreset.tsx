'use client';

import { useState } from 'react';
import { Button, Select } from '@/components/ui';
import { samePreset } from '@/lib/rules/info';
import type { NightRowCharacter, StView } from './types';

type Act = (fn: () => Promise<unknown>) => Promise<void>;
type Post = (path: string, body?: unknown) => Promise<unknown>;

/**
 * The Ravenkeeper's answer, set before they pick (design §9), so it's ready for their dawn card.
 * Precedence: the Spy row, then the Recluse row, then the backup fake, then the main setting.
 */
export function RavenPreset({ row, view, act, post }: { row: NightRowCharacter; view: StView; act: Act; post: Post }) {
  const raven = row.raven!;
  const nameOf = (id: string) => view.seats.find(s => s.id === id)?.displayName ?? '—';
  const charName = (id: string) => view.characters.find(c => c.id === id)?.name ?? id;

  if (raven.answer) {
    const a = raven.answer;
    return (
      <p className="mt-2 text-parchment">
        Chose <span className="font-display text-gold">{nameOf(a.pickSeatId)}</span> → shown {charName(a.shownCharacterId)}
        <span className="text-mist"> ({a.truth}) · on their dawn card</span>
      </p>
    );
  }
  return <PresetForm key={raven.preset ? 'saved' : 'new'} row={row} view={view} act={act} post={post} />;
}

function PresetForm({ row, view, act, post }: { row: NightRowCharacter; view: StView; act: Act; post: Post }) {
  const raven = row.raven!;
  const saved = raven.preset;
  const holderOf = (characterId: string) => view.seats.find(s => s.currentCharacterId === characterId)?.id ?? null;
  const [main, setMain] = useState(saved?.default ?? 'correct');
  // A Spy or Recluse fake is decided by their own rows, so it needs no backup line.
  const fakeHolder = main !== 'correct' && main !== 'spy' && main !== 'recluse' ? holderOf(main) : null;
  const [backup, setBackup] = useState(() => (saved && fakeHolder ? (saved.bySeat[fakeHolder] ?? '') : ''));
  const [spyShow, setSpyShow] = useState(() => (raven.spySeatId && saved?.bySeat[raven.spySeatId]) || 'spy');
  const [recluseShow, setRecluseShow] = useState(() => (raven.recluseSeatId && saved?.bySeat[raven.recluseSeatId]) || 'recluse');

  const bySeat: Record<string, string> = {};
  if (fakeHolder && backup) bySeat[fakeHolder] = backup;
  if (raven.recluseSeatId) bySeat[raven.recluseSeatId] = recluseShow;
  if (raven.spySeatId) bySeat[raven.spySeatId] = spyShow; // last, so the Spy row wins
  const preset = { default: main, bySeat };
  const isSaved = samePreset(saved, preset);
  const options = view.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>);

  return (
    <div className="mt-3 rounded-lg border border-gold/30 bg-ink/40 p-3">
      <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">Their answer, set in advance</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <Select aria-label="Ravenkeeper answer" value={main} onChange={e => { setMain(e.target.value); setBackup(''); }}>
          <option value="correct">Correct info</option>
          <optgroup label="Fake info">
            {view.characters.map(c => <option key={c.id} value={c.id}>Fake: {c.name}</option>)}
          </optgroup>
        </Select>
        {fakeHolder && (
          <label className="text-sm text-mist">
            If they pick the real {view.characters.find(c => c.id === main)?.name}, show instead:
            <Select aria-label="Backup fake" value={backup} onChange={e => setBackup(e.target.value)}>
              <option value="">— (their real character)</option>
              {options}
            </Select>
          </label>
        )}
        {raven.spySeatId && (
          <label className="text-sm text-mist">
            If they pick the Spy, show:
            <Select aria-label="Spy shows as" value={spyShow} onChange={e => setSpyShow(e.target.value)}>{options}</Select>
          </label>
        )}
        {raven.recluseSeatId && (
          <label className="text-sm text-mist">
            If they pick the Recluse, show:
            <Select aria-label="Recluse shows as" value={recluseShow} onChange={e => setRecluseShow(e.target.value)}>{options}</Select>
          </label>
        )}
      </div>
      <div className="mt-2 flex items-center gap-4">
        <Button block={false} variant={isSaved ? 'ghost' : 'primary'}
          onClick={() => act(() => post('raven-preset', { seatId: row.seatId, preset }))}>
          {isSaved ? 'Saved' : 'Save answer'}
        </Button>
        {!saved && <span className="text-sm text-mist">Not set: they&apos;ll see the truth.</span>}
      </div>
    </div>
  );
}
