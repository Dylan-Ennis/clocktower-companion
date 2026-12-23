'use client';

import { useId, useState } from 'react';
import { Input, Label, teamStyle } from '@/components/ui';
import { customCharacters, getScript, sourceScriptForCharacter, type Team } from '@/lib/characters';
import { travellersFor } from '@/lib/characters/travellers';

const groups: { team: Team; label: string }[] = [
  { team: 'townsfolk', label: 'Townsfolk' },
  { team: 'outsider', label: 'Outsiders' },
  { team: 'minion', label: 'Minions' },
  { team: 'demon', label: 'Demons' },
  { team: 'traveller', label: 'Travellers' },
];
const catalogue = [
  ...customCharacters.map(role => ({ id: role.id, name: role.name, team: role.team, script: sourceScriptForCharacter(role.id)?.name })),
  ...travellersFor('').map(role => ({ id: role.id, name: role.name, team: 'traveller' as const, script: getScript(role.scriptId).name })),
].sort((a, b) => a.name.localeCompare(b.name));

export function CustomScriptPicker({ selected, onSelect, disabled }: {
  selected: string[]; onSelect: (ids: string[]) => void; disabled?: boolean;
}) {
  const filterId = useId();
  const [filter, setFilter] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const query = filter.trim().toLowerCase();
  const checked = new Set(selected);
  const visible = catalogue.filter(role => (!onlySelected || checked.has(role.id))
    && (role.name.toLowerCase().includes(query) || role.script?.toLowerCase().includes(query)));

  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3 rounded-xl border border-gold/30 bg-night/80 p-3">
      <legend className="px-1 font-display text-sm text-gold">Custom script roles</legend>
      <p className="text-sm text-mist">Pick roles from any script. Selected Travellers can join after the game starts.</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-44 flex-1">
          <Label htmlFor={filterId}>Find a character</Label>
          <Input id={filterId} type="search" value={filter} onChange={event => setFilter(event.target.value)} autoComplete="off" />
        </div>
        <label className="flex min-h-11 items-center gap-2 px-1 text-sm">
          <input type="checkbox" className="size-5 accent-gold" checked={onlySelected} onChange={event => setOnlySelected(event.target.checked)} />
          Selected only
        </label>
      </div>
      <p className="text-sm text-mist" aria-live="polite">{selected.length} selected</p>
      <div className="max-h-72 space-y-4 overflow-y-auto overscroll-contain pr-1">
        {groups.map(({ team, label }) => {
          const roles = visible.filter(role => role.team === team);
          if (!roles.length) return null;
          return (
            <section key={team} aria-label={label}>
              <h3 className={`mb-1 text-sm ${teamStyle[team]}`}>{label}</h3>
              <ul className="grid gap-1 sm:grid-cols-2">
                {roles.map(role => (
                  <li key={role.id}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-gold/15 px-3 py-1.5 has-checked:border-gold/60 has-checked:bg-gold/10">
                      <input type="checkbox" checked={checked.has(role.id)} aria-label={role.name} className="size-5 shrink-0 accent-gold"
                        onChange={event => onSelect(event.target.checked ? [...selected, role.id] : selected.filter(id => id !== role.id))} />
                      <span className="min-w-0">
                        <span className="block break-words leading-tight">{role.name}</span>
                        <span className="block text-xs text-mist">{role.script}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {!visible.length && <p className="py-2 text-sm text-mist">No matching characters.</p>}
      </div>
    </fieldset>
  );
}
