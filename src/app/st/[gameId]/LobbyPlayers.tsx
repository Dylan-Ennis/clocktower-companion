'use client';

import { useState, type FormEvent } from 'react';
import { Button, Card, Input, Label, Select } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { api } from '@/lib/client/api';
import { flushSaves } from '@/lib/client/saveQueue';
import { MAX_PLAYERS, MIN_PLAYERS } from '@/lib/rules/setup';
import { SeatOrder } from './SeatOrder';
import type { StView } from './types';

export function LobbyPlayers({ view: { game, seats }, act }: { view: StView; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const confirm = useConfirm();
  const [playerName, setPlayerName] = useState('');
  const [editedCount, setEditedCount] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const playerCount = editedCount ?? game.playerCount;
  const largestOccupiedSeat = seats.at(-1)?.seatNumber ?? 0;
  const counts = Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, index) => index + MIN_PLAYERS);
  const playersUrl = `/api/games/${game.id}/st/players`;
  const seatsUrl = `/api/games/${game.id}/st/seats`;

  async function save(change: () => Promise<void>) {
    setSaving(true);
    try {
      await act(change);
    } finally {
      setSaving(false);
    }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(async () => {
      await api(playersUrl, { method: 'POST', body: { playerName } });
      setPlayerName('');
    });
  }

  return (
    <Card>
      <h2 className="text-lg">Seating</h2>
      <div className="mt-3 grid gap-4">
        <form onSubmit={add} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div>
            <Label htmlFor="lobby-player-name">Player name</Label>
            <Input id="lobby-player-name" value={playerName} maxLength={24} required
              onChange={event => setPlayerName(event.target.value)} />
          </div>
          <Button type="submit" block={false} disabled={saving || !playerName.trim() || seats.length >= game.playerCount}>Add player</Button>
        </form>
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div>
            <Label htmlFor="lobby-player-count">Player count</Label>
            <Select id="lobby-player-count" value={playerCount} disabled={saving}
              onChange={event => setEditedCount(Number(event.target.value))}>
              {counts.map(count => <option key={count} value={count} disabled={count < largestOccupiedSeat}>{count}</option>)}
            </Select>
          </div>
          <Button variant="ghost" block={false} disabled={saving || playerCount === game.playerCount}
            onClick={() => save(async () => {
              await flushSaves();
              await api(playersUrl, { method: 'PUT', body: { playerCount } });
              setEditedCount(null);
            })}>Update player count</Button>
        </div>
      </div>
      <p className="mb-3 mt-3 text-sm text-mist">Players you add can claim their seat by name using the current room code.</p>
      {seats.length === 0 ? <p className="text-mist">No one has joined yet.</p> : (
        <SeatOrder
          seats={seats}
          playerCount={game.playerCount}
          onMove={(seatId, seatNumber) => act(() => api(seatsUrl, { method: 'PATCH', body: { seatId, seatNumber } }))}
          onReorder={seatIds => act(() => api(seatsUrl, { method: 'POST', body: { seatIds } }))}
          onRelease={async seat => {
            if (await confirm(`Release ${seat.displayName}'s seat? They can rejoin from any phone.`)) {
              await act(() => api(`${seatsUrl}?seatId=${seat.id}`, { method: 'DELETE' }));
            }
          }}
          onRemove={async seat => {
            const setupNote = game.status === 'setup' ? ' Review the character setup before starting.' : '';
            if (await confirm(`Remove ${seat.displayName} from the lobby?${setupNote}`)) {
              await act(() => api(`${seatsUrl}?seatId=${seat.id}&remove=1`, { method: 'DELETE' }));
            }
          }}
        />
      )}
    </Card>
  );
}
