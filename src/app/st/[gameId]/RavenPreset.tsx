'use client';

import { useState } from 'react';
import { Button, Select } from '@/components/ui';
import { samePreset } from '@/lib/rules/info';
import type { NightRowCharacter, StView } from './types';

type Act = (fn: () => Promise<unknown>) => Promise<void>;
type Post = (path: string, body?: unknown) => Promise<unknown>;

/**
 * The triggered answer, set before they pick (design §9), so it's ready for their dawn card.
 * Precedence: good registration, evil registration, the backup fake, then the main setting.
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
  const { preset: saved, registersGoodSeatId, registersEvilSeatId } = row.raven!;
  const actor = view.characters.find(c => c.id === row.actingAs)?.name ?? 'Character';
  // The registration seats come from dusk. Prefer their characters from the same snapshot.
  const registrationCharacter = (seatId: string | null) => {
    const nightRow = view.night?.rows.find(r => r.kind === 'character' && r.seatId === seatId);
    const id = nightRow?.kind === 'character' ? nightRow.characterId : view.seats.find(s => s.id === seatId)?.currentCharacterId;
    return view.characters.find(c => c.id === id);
  };
  const registersGood = registrationCharacter(registersGoodSeatId);
  const registersEvil = registrationCharacter(registersEvilSeatId);
  const [main, setMain] = useState(saved?.default ?? 'correct');
  // A registration seat has its own override, so it needs no backup line.
  const holder = main === 'correct' ? null : view.seats.find(s => s.currentCharacterId === main)?.id ?? null;
  const fakeHolder = holder !== registersGoodSeatId && holder !== registersEvilSeatId ? holder : null;
  const [backup, setBackup] = useState(() => (saved && fakeHolder ? (saved.bySeat[fakeHolder] ?? '') : ''));
  const [goodShow, setGoodShow] = useState(() => (registersGoodSeatId && saved?.bySeat[registersGoodSeatId]) || registersGood?.id || '');
  const [evilShow, setEvilShow] = useState(() => (registersEvilSeatId && saved?.bySeat[registersEvilSeatId]) || registersEvil?.id || '');

  const bySeat: Record<string, string> = {};
  if (fakeHolder && backup) bySeat[fakeHolder] = backup;
  if (registersEvilSeatId && evilShow) bySeat[registersEvilSeatId] = evilShow;
  if (registersGoodSeatId && goodShow) bySeat[registersGoodSeatId] = goodShow;
  const preset = { default: main, bySeat };
  const isSaved = samePreset(saved, preset);
  const options = view.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>);
  const registrations = [
    { character: registersGood, show: goodShow, setShow: setGoodShow },
    { character: registersEvil, show: evilShow, setShow: setEvilShow },
  ];

  return (
    <div className="mt-3 rounded-lg border border-gold/30 bg-ink/40 p-3">
      <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">Their answer, set in advance</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <Select aria-label={`${actor} answer`} value={main} onChange={e => { setMain(e.target.value); setBackup(''); }}>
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
        {registrations.map(({ character, show, setShow }) => character && (
          <label key={character.id} className="text-sm text-mist">
            If they pick the {character.name}, show:
            <Select aria-label={`${character.name} shows as`} value={show} onChange={e => setShow(e.target.value)}>{options}</Select>
          </label>
        ))}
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
