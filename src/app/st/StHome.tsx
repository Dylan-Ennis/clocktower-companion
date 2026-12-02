'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, Card, ErrorText, Input, Label, Select, Sigil, Title } from '@/components/ui';
import { api, ApiError, storage } from '@/lib/client/api';

interface SavedGroup { groupCode: string; name: string }
interface RecentGame { gameId: string; roomCode: string; createdAt: number; stCode?: string }
interface GroupInfo { id: string; name: string; groupCode: string; isAdmin: boolean }
interface PlayerSummary { id: string; displayName: string }

const GROUP_KEY = 'cc_st_group';
const GAMES_KEY = 'cc_st_games';

export function StHome() {
  const router = useRouter();
  const [group, setGroup] = useState<GroupInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [newCodes, setNewCodes] = useState<{ groupCode: string; adminCode: string } | null>(null);
  const [recent, setRecent] = useState<RecentGame[]>([]);

  // Restore this device's group (if its admin cookie is still valid) and recent games.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      const saved = storage.get<SavedGroup>(GROUP_KEY);
      const g = saved
        ? await api<GroupInfo>(`/api/groups/${saved.groupCode}`).then(x => (x.isAdmin ? x : null), () => null)
        : null;
      if (cancelled) return;
      setRecent(storage.get<RecentGame[]>(GAMES_KEY) ?? []);
      setGroup(g);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  function opened(g: GroupInfo) {
    storage.set(GROUP_KEY, { groupCode: g.groupCode, name: g.name } satisfies SavedGroup);
    setGroup(g);
  }

  if (loading) return <div className="flex flex-1 items-center justify-center"><Sigil size={100} /></div>;

  return (
    <div className="rise flex flex-1 flex-col gap-5">
      <div className="flex justify-center"><Sigil size={72} /></div>
      <Title sub={group ? group.name : 'Set up your group once, then start games from here.'}>Storyteller</Title>

      {newCodes && (
        <Card className="border-gold/60">
          <h2 className="text-lg text-gold">Write these down</h2>
          <p className="mt-1 text-mist">The group code is for players and stats. The admin code lets you start games on another device. It won&apos;t be shown again.</p>
          <dl className="mt-3 grid gap-2">
            <div><dt className="text-xs uppercase tracking-widest text-mist">Group code</dt><dd className="font-display text-2xl tracking-[0.3em]">{newCodes.groupCode}</dd></div>
            <div><dt className="text-xs uppercase tracking-widest text-mist">Admin code</dt><dd className="break-all font-mono text-sm text-parchment">{newCodes.adminCode}</dd></div>
          </dl>
          <Button variant="ghost" className="mt-4" onClick={() => setNewCodes(null)}>I saved them</Button>
        </Card>
      )}

      {group ? (
        <NewGame group={group} onCreated={(gameId, roomCode, stCode) => {
          const games = [{ gameId, roomCode, createdAt: Date.now(), stCode }, ...recent].slice(0, 8);
          storage.set(GAMES_KEY, games);
          router.push(`/st/${gameId}`);
        }} />
      ) : (
        <>
          <CreateGroup onCreated={(g, codes) => { opened(g); setNewCodes(codes); }} />
          <OpenGroup onOpened={opened} />
        </>
      )}

      {recent.length > 0 && (
        <Card>
          <h2 className="text-base text-gold">Recent games on this device</h2>
          <ul className="mt-2 flex flex-col gap-2">
            {recent.map(g => (
              <li key={g.gameId}>
                <Link href={`/st/${g.gameId}`} className="flex min-h-12 items-center justify-between rounded-xl border border-gold/20 bg-dusk/40 px-4 hover:border-gold/60">
                  <span className="font-display tracking-[0.3em]">{g.roomCode}</span>
                  <span className="text-sm text-mist">{new Date(g.createdAt).toLocaleDateString()}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {group && (
        <Link href={`/stats/${group.groupCode}`} className="mt-4 inline-flex min-h-12 items-center justify-center font-display tracking-wider text-gold underline-offset-4 hover:underline">
          Group stats
        </Link>
      )}

      {group && (
        <button className="mt-auto min-h-12 text-center text-mist underline-offset-4 hover:underline" onClick={() => { storage.remove(GROUP_KEY); setGroup(null); }}>
          Use a different group
        </button>
      )}
    </div>
  );
}

function CreateGroup({ onCreated }: { onCreated: (g: GroupInfo, codes: { groupCode: string; adminCode: string }) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ groupId: string; groupCode: string; adminCode: string; name: string }>('/api/groups', { method: 'POST', body: { name } });
      onCreated({ id: r.groupId, name: r.name, groupCode: r.groupCode, isAdmin: true }, { groupCode: r.groupCode, adminCode: r.adminCode });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the group.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <h2 className="text-lg">New group</h2>
      <p className="mb-3 text-mist">Your friend circle. Games, names and stats live here.</p>
      <form onSubmit={submit}>
        <Label htmlFor="gname">Group name</Label>
        <Input id="gname" value={name} onChange={e => setName(e.target.value)} maxLength={40} placeholder="Tuesday Clocktower" />
        <ErrorText>{error}</ErrorText>
        <Button className="mt-4" type="submit" disabled={!name.trim() || busy}>Create group</Button>
      </form>
    </Card>
  );
}

function OpenGroup({ onOpened }: { onOpened: (g: GroupInfo) => void }) {
  const [code, setCode] = useState('');
  const [admin, setAdmin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/api/groups/${encodeURIComponent(code)}/admin`, { method: 'POST', body: { adminCode: admin } });
      onOpened(await api<GroupInfo>(`/api/groups/${encodeURIComponent(code)}`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not open that group.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <h2 className="text-lg">Open an existing group</h2>
      <form onSubmit={submit} className="mt-3 flex flex-col gap-3">
        <div>
          <Label htmlFor="ocode">Group code</Label>
          <Input id="ocode" value={code} onChange={e => setCode(e.target.value.toUpperCase().slice(0, 6))} autoCapitalize="characters" className="font-display tracking-[0.3em]" />
        </div>
        <div>
          <Label htmlFor="oadmin">Admin code</Label>
          <Input id="oadmin" value={admin} onChange={e => setAdmin(e.target.value)} type="password" autoComplete="off" />
        </div>
        <ErrorText>{error}</ErrorText>
        <Button variant="ghost" type="submit" disabled={code.length !== 6 || !admin || busy}>Open group</Button>
      </form>
    </Card>
  );
}

function NewGame({ group, onCreated }: { group: GroupInfo; onCreated: (gameId: string, roomCode: string, stCode: string) => void }) {
  const [count, setCount] = useState(7);
  const [stName, setStName] = useState('');
  const [players, setPlayers] = useState<PlayerSummary[]>([]);
  const [practice, setPractice] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ players: PlayerSummary[] }>(`/api/groups/${group.groupCode}/players?q=`).then(r => setPlayers(r.players)).catch(() => {});
  }, [group.groupCode]);

  const existing = players.find(p => p.displayName.toLowerCase() === stName.trim().replace(/\s+/g, ' ').toLowerCase());

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ gameId: string; roomCode: string; stCode: string }>('/api/games', {
        method: 'POST',
        body: { groupCode: group.groupCode, scriptId: 'trouble-brewing', playerCount: count, isPractice: practice,
          storyteller: existing ? { playerId: existing.id } : { newName: stName } },
      });
      onCreated(r.gameId, r.roomCode, r.stCode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the game.');
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="text-lg">New game</h2>
      <p className="mb-3 text-mist">Group code <span className="font-display tracking-[0.25em] text-gold">{group.groupCode}</span></p>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div>
          <Label htmlFor="script">Script</Label>
          <Select id="script" value="trouble-brewing" onChange={() => {}}>
            <option value="trouble-brewing">Trouble Brewing</option>
          </Select>
        </div>
        <div>
          <Label>Players</Label>
          <div className="flex items-center gap-3">
            <Button type="button" variant="ghost" block={false} className="w-14 font-body text-2xl" onClick={() => setCount(c => Math.max(5, c - 1))} aria-label="Fewer players">−</Button>
            <span className="flex-1 text-center font-display text-3xl">{count}</span>
            <Button type="button" variant="ghost" block={false} className="w-14 font-body text-2xl" onClick={() => setCount(c => Math.min(15, c + 1))} aria-label="More players">+</Button>
          </div>
        </div>
        <div>
          <Label htmlFor="stname">Your name (Storyteller)</Label>
          <Input id="stname" value={stName} onChange={e => setStName(e.target.value)} list="known-players" maxLength={24} autoComplete="off" />
          <datalist id="known-players">{players.map(p => <option key={p.id} value={p.displayName} />)}</datalist>
          {stName.trim() && <p className="mt-1 text-sm text-mist">{existing ? `Using ${existing.displayName} from this group.` : 'A new name will be added to the group.'}</p>}
        </div>
        <label className="flex min-h-12 items-center gap-3 text-lg">
          <input type="checkbox" checked={practice} onChange={e => setPractice(e.target.checked)} className="h-5 w-5 accent-blood-bright" />
          Practice game (left out of stats)
        </label>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" disabled={!stName.trim() || busy}>Create game</Button>
      </form>
    </Card>
  );
}
