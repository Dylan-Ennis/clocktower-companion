'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { useBusy } from '@/lib/client/useBusy';
import { Button, Card, ErrorText, Input, Label, Sigil, Title } from '@/components/ui';
import { api, ApiError, IDENTITY_KEY, storage, type Identity } from '@/lib/client/api';

interface Room { gameId: string; groupId: string; groupName: string; open: boolean; online?: boolean }
interface PlayerSummary { id: string; displayName: string }
type Step = 'code' | 'confirm' | 'name';

/**
 * Next.js keeps this page's state after you leave it. Each fresh visit (a "Join the next game"
 * link, say) starts the steps from the top; Back still returns to where you were.
 */
export function JoinFlow() {
  const { bfcacheId } = useRouter();
  return <JoinSteps key={bfcacheId} />;
}

function JoinSteps() {
  const router = useRouter();
  const params = useSearchParams();
  const [step, setStep] = useState<Step>('code');
  const [code, setCode] = useState((params.get('code') ?? '').toUpperCase().slice(0, 4));
  const [room, setRoom] = useState<Room | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [name, setName] = useState('');
  const [suggestions, setSuggestions] = useState<PlayerSummary[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useBusy();

  // Someone coming back on a new phone: their own name, once typed in full. Nobody else's is shown.
  useEffect(() => {
    if (step !== 'name' || !room) return;
    const t = window.setTimeout(() => {
      api<{ players: PlayerSummary[] }>(`/api/rooms/${encodeURIComponent(code)}/players?q=${encodeURIComponent(name)}`)
        .then(r => setSuggestions(r.players.slice(0, 1)))
        .catch(() => setSuggestions([]));
    }, 180);
    return () => window.clearTimeout(t);
  }, [name, step, room, code]);

  async function findRoom(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = await api<Room>(`/api/rooms/${encodeURIComponent(code.trim())}`);
      // Already seated from this phone (e.g. the tab was closed)? Go straight back to the game.
      const seated = await api(`/api/games/${r.gameId}/me`).then(() => true, () => false);
      if (seated) { router.replace(`/play/${r.gameId}`); return; }
      setRoom(r);
      const me = storage.get<Identity>(IDENTITY_KEY);
      if (me && me.groupId === r.groupId) {
        setIdentity(me);
        setStep('confirm');
      } else {
        setStep('name');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not find that room.');
    } finally {
      setBusy(false);
    }
  }

  async function join(player: { playerId: string } | { newName: string }) {
    if (!room) return;
    setError('');
    setBusy(true);
    try {
      const r = await api<{ gameId: string; player: PlayerSummary }>('/api/join', { method: 'POST', body: { roomCode: code, player } });
      storage.set(IDENTITY_KEY, { groupId: room.groupId, playerId: r.player.id, displayName: r.player.displayName } satisfies Identity);
      router.replace(`/play/${r.gameId}`);
    } catch (err) {
      // "Playing as X?" for a name that no longer exists (merged away): forget it and ask again.
      if ('playerId' in player && player.playerId === identity?.playerId && err instanceof ApiError && err.code === 'PLAYER_GONE') {
        storage.remove(IDENTITY_KEY);
        setIdentity(null);
        setStep('name');
        setError("That name isn't in this group any more. Type your name.");
      } else {
        setError(err instanceof ApiError ? err.message : 'Could not join. Try again.');
      }
      setBusy(false);
    }
  }

  const exact = suggestions.find(s => s.displayName.toLowerCase() === name.trim().replace(/\s+/g, ' ').toLowerCase());

  return (
    <div className="rise flex flex-1 flex-col">
      <div className="mb-4 flex justify-center"><Sigil size={72} /></div>

      {step === 'code' && (
        <>
          <Title sub="Ask the Storyteller for the four-letter code.">Join a game</Title>
          <Card>
            <form onSubmit={findRoom}>
              <Label htmlFor="code">Room code</Label>
              <Input
                id="code"
                value={code}
                onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))}
                autoCapitalize="characters"
                autoComplete="off"
                inputMode="text"
                placeholder="ABCD"
                className="text-center font-display text-3xl tracking-[0.5em]"
                autoFocus
              />
              <ErrorText>{error}</ErrorText>
              <Button type="submit" className="mt-4" disabled={code.length !== 4 || busy}>Continue</Button>
            </form>
          </Card>
        </>
      )}

      {step === 'confirm' && identity && (
        <>
          <Title sub={room?.groupName}>Welcome back</Title>
          <Card className="text-center">
            <p className="text-xl">Playing as <span className="font-display text-gold">{identity.displayName}</span>?</p>
            {room?.online && <OnlineNote />}
            <ErrorText>{error}</ErrorText>
            <div className="mt-5 flex flex-col gap-3">
              <Button onClick={() => join({ playerId: identity.playerId })} disabled={busy}>Yes, that&apos;s me</Button>
              <Button variant="ghost" onClick={() => { setStep('name'); setError(''); }} disabled={busy}>Not me</Button>
            </div>
          </Card>
        </>
      )}

      {step === 'name' && (
        <>
          <Title sub={room?.groupName}>Who are you?</Title>
          <Card>
            <Label htmlFor="name">Your name</Label>
            <Input id="name" value={name} onChange={e => setName(e.target.value)} maxLength={24} autoComplete="off" placeholder="Type your name" autoFocus />
            {exact && (
              <ul className="mt-3 flex flex-col gap-2" aria-label="Is this you?">
                {[exact].map(p => (
                  <li key={p.id}>
                    <button
                      onClick={() => join({ playerId: p.id })}
                      disabled={busy}
                      className="flex min-h-12 w-full items-center justify-between rounded-xl border border-gold/20 bg-dusk/50 px-4 text-left text-lg hover:border-gold/60"
                    >
                      <span>{p.displayName}</span>
                      <span className="font-display text-xs uppercase tracking-widest text-gold">That&apos;s me</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {room?.online && <OnlineNote />}
            <ErrorText>{error}</ErrorText>
            {name.trim() && !exact && (
              <Button className="mt-4" onClick={() => join({ newName: name })} disabled={busy}>
                Join as new player &ldquo;{name.trim().replace(/\s+/g, ' ')}&rdquo;
              </Button>
            )}
            {exact && <p className="mt-3 text-sm text-mist">That name is taken. If it&apos;s you, tap it above. If not, add a last initial.</p>}
          </Card>
        </>
      )}

      <div className="mt-auto pt-6 text-center">
        {step === 'code' ? <Link href="/" className="inline-flex min-h-12 items-center px-3 text-mist underline-offset-4 hover:underline">Back</Link> : (
          <button className="min-h-12 px-3 text-mist underline-offset-4 hover:underline" onClick={() => { setStep('code'); setError(''); }}>Use a different code</button>
        )}
      </div>
    </div>
  );
}

/** Online games save every message, private ones too, for the group's stats once the game ends. */
function OnlineNote() {
  return (
    <p className="mt-3 text-sm text-mist">
      An online game: you vote and talk on your phone. Every message, private ones too, is saved and shared in the group&apos;s stats once the game ends.
    </p>
  );
}
