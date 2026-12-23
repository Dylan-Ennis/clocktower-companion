'use client';

import { useState, type FormEvent } from 'react';
import { Button, Card, Input, Label, Select } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { CUSTOM_SCRIPT_ID } from '@/lib/characters';
import { travellersFor } from '@/lib/characters/travellers';
import { api } from '@/lib/client/api';
import type { StView } from './types';

export function PlayingPlayers({ view, act }: { view: StView; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const confirm = useConfirm();
  const [playerName, setPlayerName] = useState('');
  /** An official Traveller's id, or empty for a Custom one. */
  const [type, setType] = useState('');
  const [roleName, setRoleName] = useState('');
  const [ability, setAbility] = useState('');
  const [alignment, setAlignment] = useState<'good' | 'evil'>('good');
  const [saving, setSaving] = useState(false);
  const endpoint = `/api/games/${view.game.id}/st/travellers`;
  const custom = view.game.scriptId === CUSTOM_SCRIPT_ID;
  const travellers = travellersFor(view.game.scriptId, view.game.customRoleIds);
  const official = travellers.find(t => t.id === type);
  const seated = new Set(view.seats.map(s => s.travellerRole));
  const playersUrl = `/api/games/${view.game.id}/st/players`;

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await act(async () => {
        await api(endpoint, { method: 'POST', body: official ? { playerName, travellerType: official.id, alignment } : { playerName, roleName, ability, alignment } });
        setPlayerName('');
        setType('');
        setRoleName('');
        setAbility('');
        setAlignment('good');
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <h2 className="text-lg">Players</h2>
      <p className="mt-1 text-sm text-mist">New arrivals join as Travellers. Returning players can claim their original seat by name in room {view.game.roomCode}.</p>
      {view.seats.length > 0 && (
        <ul aria-label="Players in the game" className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
          {view.seats.map(seat => (
            <li key={seat.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-300/25 px-3 py-2">
              <div className="min-w-0">
                <p className="break-words">{seat.seatNumber}. {seat.displayName}</p>
                {seat.travellerRole && <p className="text-sm text-mist">{seat.travellerRole} · {seat.alignment === 'evil' ? 'Evil' : 'Good'}</p>}
              </div>
              <Button variant="ghost" block={false} aria-label={`Remove ${seat.displayName}`}
                onClick={async () => {
                  if (await confirm(`Remove ${seat.displayName} from the game?`)) {
                    await act(() => api(playersUrl, { method: 'DELETE', body: { seatId: seat.id } }));
                  }
                }}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      {!!view.departedSeats?.length && (
        <div className="mt-4">
          <h3 className="text-sm text-mist">Removed players</h3>
          <ul className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
            {view.departedSeats.map(seat => (
              <li key={seat.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-mist/20 px-3 py-2">
                <span className="min-w-0 break-words">{seat.displayName}</span>
                <Button variant="ghost" block={false} aria-label={`Return ${seat.displayName}`}
                  onClick={() => act(() => api(playersUrl, { method: 'PATCH', body: { seatId: seat.id } }))}>Return</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {custom && !travellers.length ? (
        <p className="mt-3 text-sm text-mist">This script has no Travellers.</p>
      ) : <details className="mt-3 rounded-lg border border-gold/25 p-3">
        <summary className="cursor-pointer text-gold">Add a Traveller</summary>
        <form onSubmit={add} className="mt-4 grid gap-3">
          <div>
            <Label htmlFor="traveller-type">Traveller</Label>
            <Select id="traveller-type" value={type} onChange={event => setType(event.target.value)}>
              <option value="">{custom ? 'Choose a Traveller' : 'Custom'}</option>
              {custom ? travellers.map(t => (
                <option key={t.id} value={t.id} disabled={seated.has(t.name)}>{t.name}</option>
              )) : [true, false].map(thisScript => (
                <optgroup key={String(thisScript)} label={thisScript ? 'This script' : 'Other scripts'}>
                  {travellers.filter(t => (t.scriptId === view.game.scriptId) === thisScript).map(t => (
                    <option key={t.id} value={t.id} disabled={seated.has(t.name)}>{t.name}</option>
                  ))}
                </optgroup>
              ))}
            </Select>
            {official && <p className="mt-1 text-sm text-mist">{official.ability}</p>}
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
            <div>
              <Label htmlFor="traveller-player">Player name</Label>
              <Input id="traveller-player" value={playerName} maxLength={24} required onChange={event => setPlayerName(event.target.value)} />
            </div>
            {!custom && !official && <div>
              <Label htmlFor="traveller-role">Traveller role</Label>
              <Input id="traveller-role" value={roleName} maxLength={80} placeholder="Traveller" onChange={event => setRoleName(event.target.value)} />
            </div>}
            <div>
              <Label htmlFor="traveller-alignment">Private alignment</Label>
              <Select id="traveller-alignment" value={alignment} onChange={event => setAlignment(event.target.value === 'evil' ? 'evil' : 'good')}>
                <option value="good">Good</option>
                <option value="evil">Evil</option>
              </Select>
            </div>
          </div>
          {!custom && !official && <div>
            <Label htmlFor="traveller-ability">Public ability note (optional)</Label>
            <Input id="traveller-ability" value={ability} maxLength={500} onChange={event => setAbility(event.target.value)} />
          </div>}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" block={false} disabled={saving || !playerName.trim() || (custom && !official)}>Add Traveller</Button>
            <a href="https://wiki.bloodontheclocktower.com/Travellers" target="_blank" rel="noreferrer"
              className="text-sm text-gold underline underline-offset-4">Traveller reference</a>
          </div>
        </form>
      </details>}
    </Card>
  );
}
