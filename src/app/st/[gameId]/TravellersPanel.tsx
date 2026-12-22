'use client';

import { useState, type FormEvent } from 'react';
import { Button, Card, Input, Label, Select } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { api } from '@/lib/client/api';
import type { StView } from './types';

export function TravellersPanel({ view, act }: { view: StView; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const confirm = useConfirm();
  const [playerName, setPlayerName] = useState('');
  const [roleName, setRoleName] = useState('');
  const [ability, setAbility] = useState('');
  const [alignment, setAlignment] = useState<'good' | 'evil'>('good');
  const [saving, setSaving] = useState(false);
  const endpoint = `/api/games/${view.game.id}/st/travellers`;
  const travellers = view.seats.filter(seat => seat.travellerRole);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await act(async () => {
        await api(endpoint, { method: 'POST', body: { playerName, roleName, ability, alignment } });
        setPlayerName('');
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
      <h2 className="text-lg">Travellers</h2>
      <p className="mt-1 text-sm text-mist">Add a player by name, then have them join room {view.game.roomCode} with that name.</p>
      {travellers.length > 0 && (
        <ul className="mt-3 grid gap-2">
          {travellers.map(seat => (
            <li key={seat.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-300/25 px-3 py-2">
              <div className="min-w-0">
                <p className="break-words">{seat.seatNumber}. {seat.displayName} · {seat.travellerRole}</p>
                <p className="text-sm text-mist">{seat.alignment === 'evil' ? 'Evil' : 'Good'}{!seat.isAlive && ' · Dead'}</p>
              </div>
              <Button variant="ghost" block={false} aria-label={`Remove ${seat.displayName}`}
                onClick={async () => {
                  if (await confirm(`Remove ${seat.displayName} from the game?`)) {
                    await act(() => api(endpoint, { method: 'DELETE', body: { seatId: seat.id } }));
                  }
                }}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      <details className="mt-3 rounded-lg border border-gold/25 p-3">
        <summary className="cursor-pointer text-gold">Add a Traveller</summary>
        <form onSubmit={add} className="mt-4 grid gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label htmlFor="traveller-player">Player name</Label>
              <Input id="traveller-player" value={playerName} maxLength={24} required onChange={event => setPlayerName(event.target.value)} />
            </div>
            <div>
              <Label htmlFor="traveller-role">Traveller role</Label>
              <Input id="traveller-role" value={roleName} maxLength={80} required onChange={event => setRoleName(event.target.value)} />
            </div>
            <div>
              <Label htmlFor="traveller-alignment">Private alignment</Label>
              <Select id="traveller-alignment" value={alignment} onChange={event => setAlignment(event.target.value === 'evil' ? 'evil' : 'good')}>
                <option value="good">Good</option>
                <option value="evil">Evil</option>
              </Select>
            </div>
          </div>
          <div>
            <Label htmlFor="traveller-ability">Public ability note (optional)</Label>
            <Input id="traveller-ability" value={ability} maxLength={500} onChange={event => setAbility(event.target.value)} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" block={false} disabled={saving || !playerName.trim() || !roleName.trim()}>Add Traveller</Button>
            <a href="https://wiki.bloodontheclocktower.com/Travellers" target="_blank" rel="noreferrer"
              className="text-sm text-gold underline underline-offset-4">Traveller reference</a>
          </div>
        </form>
      </details>
    </Card>
  );
}
