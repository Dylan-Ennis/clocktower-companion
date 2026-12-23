'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { useBusy } from '@/lib/client/useBusy';
import { Button, Card, ErrorText, Input, Label, Select, Sigil, Title } from '@/components/ui';
import { api, ApiError, storage } from '@/lib/client/api';
import { CUSTOM_SCRIPT_ID, customCharacters, getScript, playableScriptIds } from '@/lib/characters';
import { MAX_PLAYERS, MIN_PLAYERS, OFFICIAL_MIN_PLAYERS } from '@/lib/rules/setup';
import { CustomScriptPicker } from './CustomScriptPicker';

interface SavedGroup { groupCode: string; name: string }
interface RecentGame { gameId: string; roomCode: string; createdAt: number; stCode?: string }
interface GroupInfo { id: string; name: string; groupCode: string; isAdmin: boolean }
interface PlayerSummary { id: string; displayName: string }

const GROUP_KEY = 'cc_st_group';
const GAMES_KEY = 'cc_st_games';
const ST_NAME_KEY = 'cc_st_name';

/** "New game" from a finished game: same group, same room code. */
interface After { gameId: string; players: number; roomCode: string }

/** Each fresh visit (after "New game", say) starts clean; Back still returns to where you were. */
export function StHome() {
  const { bfcacheId } = useRouter();
  return <StHomeScreen key={bfcacheId} />;
}

function StHomeScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const afterId = params.get('after');
  const after: After | null = afterId
    ? { gameId: afterId, players: Number(params.get('players')) || 7, roomCode: (params.get('code') ?? '').toUpperCase().slice(0, 4) }
    : null;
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
          <p className="mt-1 text-mist">Only you need these, not the players. The group code opens the group&apos;s stats; the admin code lets you start games on another device and won&apos;t be shown again.</p>
          <dl className="mt-3 grid gap-2">
            <div><dt className="text-xs uppercase tracking-widest text-mist">Group code</dt><dd className="font-display text-2xl tracking-[0.3em]">{newCodes.groupCode}</dd></div>
            <div><dt className="text-xs uppercase tracking-widest text-mist">Admin code</dt><dd className="break-all font-mono text-sm text-parchment">{newCodes.adminCode}</dd></div>
          </dl>
          <Button variant="ghost" className="mt-4" onClick={() => setNewCodes(null)}>I saved them</Button>
        </Card>
      )}

      {group ? (
        <NewGame group={group} after={after} onCreated={(gameId, roomCode, stCode) => {
          const games = [{ gameId, roomCode, createdAt: Date.now(), stCode }, ...recent].slice(0, 8);
          storage.set(GAMES_KEY, games);
          router.push(`/st/${gameId}`);
        }} />
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <CreateGroup onCreated={(g, codes) => { opened(g); setNewCodes(codes); }} />
          <OpenGroup onOpened={opened} />
        </div>
      )}

      {recent.length > 0 && (
        <Card>
          <h2 className="text-base text-gold">Recent games on this device</h2>
          <ul className="mt-2 grid gap-2 lg:grid-cols-2">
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

      {group && <GroupDetails group={group} onLeave={() => { storage.remove(GROUP_KEY); setGroup(null); }} />}
    </div>
  );
}

function CreateGroup({ onCreated }: { onCreated: (g: GroupInfo, codes: { groupCode: string; adminCode: string }) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useBusy();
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
  const [busy, setBusy] = useBusy();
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

/** The group's code and stats, out of the way until the Storyteller opens them. */
function GroupDetails({ group, onLeave }: { group: GroupInfo; onLeave: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-auto flex flex-col items-center">
      <Button variant="quiet" block={false} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {open ? 'Hide group details' : 'Group details'}
      </Button>
      {open && (
        <Card className="mt-2 w-full">
          <p className="text-mist">{group.name}</p>
          <p className="mt-2">Group code <span className="font-display tracking-[0.25em] text-gold">{group.groupCode}</span></p>
          <p className="mt-1 text-sm text-mist">
            Only you need this: it opens the group&apos;s stats, and (with the admin code you saved when the group was made) lets
            you run games from another device. Players only need the room code.
          </p>
          <Link href={`/stats/${group.groupCode}`} className="mt-3 inline-flex min-h-12 items-center font-display tracking-wider text-gold underline-offset-4 hover:underline">
            Group stats
          </Link>
          <button className="block min-h-12 text-mist underline-offset-4 hover:underline" onClick={onLeave}>
            Use a different group
          </button>
        </Card>
      )}
    </div>
  );
}

// Scripts not released yet are listed only where NEXT_PUBLIC_ALLOW_UNRELEASED_SCRIPTS is 1 (set at build time).
const SCRIPT_IDS = playableScriptIds(process.env.NEXT_PUBLIC_ALLOW_UNRELEASED_SCRIPTS === '1');

function NewGame({ group, after, onCreated }: {
  group: GroupInfo; after: After | null; onCreated: (gameId: string, roomCode: string, stCode: string) => void;
}) {
  const [scriptId, setScriptId] = useState(SCRIPT_IDS[0] ?? '');
  const [customRoleIds, setCustomRoleIds] = useState<string[]>([]);
  const [count, setCount] = useState(after?.players ?? 7);
  const [stName, setStName] = useState(() => storage.get<string>(ST_NAME_KEY) ?? '');
  const [players, setPlayers] = useState<PlayerSummary[]>([]);
  const [wantsPractice, setPractice] = useState(false);
  // "New game" keeps the last game's mode unless the Storyteller picks one here.
  const [playMode, setPlayMode] = useState<'in_person' | 'online' | null>(after ? null : 'in_person');
  // Under 5 players isn't an official game size, nor is a script not released yet: the server saves either as practice whatever is sent.
  const small = count < OFFICIAL_MIN_PLAYERS;
  const unreleased = !!scriptId && !getScript(scriptId).playable;
  const custom = scriptId === CUSTOM_SCRIPT_ID;
  const hasRoles = !custom || customCharacters.some(role => customRoleIds.includes(role.id));
  const practice = wantsPractice || small || unreleased;
  const [error, setError] = useState('');
  const [busy, setBusy] = useBusy();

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
        body: { groupCode: group.groupCode, scriptId, playerCount: count, isPractice: practice,
          ...(custom ? { customRoleIds } : {}),
          storyteller: existing ? { playerId: existing.id } : { newName: stName },
          ...(after ? { previousGameId: after.gameId } : {}), ...(playMode ? { playMode } : {}) },
      });
      storage.set(ST_NAME_KEY, stName.trim());
      onCreated(r.gameId, r.roomCode, r.stCode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the game.');
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="text-lg">New game</h2>
      {after?.roomCode
        ? <p className="mb-3 text-mist">Same room code: <span className="font-display tracking-[0.25em] text-gold">{after.roomCode}</span>. Players from the last game tap &ldquo;Join the next game&rdquo;; anyone new joins with the code.</p>
        : <div className="mb-3" />}
      <form onSubmit={submit} className={`grid items-start gap-4 lg:gap-x-6 ${custom ? 'lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : 'lg:grid-cols-2'}`}>
        <div className="grid min-w-0 gap-4">
          <div>
            <Label htmlFor="script">Script</Label>
            <Select id="script" value={scriptId} onChange={e => setScriptId(e.target.value)}>
              {SCRIPT_IDS.map(id => <option key={id} value={id}>{getScript(id).name}</option>)}
            </Select>
          </div>
          {custom && <CustomScriptPicker selected={customRoleIds} onSelect={setCustomRoleIds} disabled={busy} />}
        </div>
        <div className={custom ? 'grid min-w-0 gap-4' : 'contents'}>
          <div>
            <Label>Players</Label>
            <div className="flex items-center gap-3">
              <Button type="button" variant="ghost" block={false} className="w-14 font-body text-2xl" disabled={count <= MIN_PLAYERS} onClick={() => setCount(c => Math.max(MIN_PLAYERS, c - 1))} aria-label="Fewer players">−</Button>
              <span className="flex-1 text-center font-display text-3xl">{count}</span>
              <Button type="button" variant="ghost" block={false} className="w-14 font-body text-2xl" disabled={count >= MAX_PLAYERS} onClick={() => setCount(c => Math.min(MAX_PLAYERS, c + 1))} aria-label="More players">+</Button>
            </div>
          </div>
          <div>
            <Label>How you&apos;re playing</Label>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="How you're playing">
              {([['in_person', 'In person'], ['online', 'Online']] as const).map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={playMode === value} onClick={() => setPlayMode(value)}
                  className={`min-h-12 rounded-xl border text-lg ${playMode === value ? 'border-gold bg-gold/20 text-parchment' : 'border-gold/30 text-mist'}`}>
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-sm text-mist">
              {playMode === 'online' ? 'Everyone votes on their phone and talks in the app’s chat.'
                : playMode === 'in_person' ? 'Talking and voting happen out loud.' : 'Same as the last game unless you pick one.'}
            </p>
          </div>
          <div className="min-w-0">
            <Label htmlFor="stname">Your name (Storyteller)</Label>
            <Input id="stname" value={stName} onChange={e => setStName(e.target.value)} list="known-players" maxLength={24} autoComplete="off" />
            <datalist id="known-players">{players.map(p => <option key={p.id} value={p.displayName} />)}</datalist>
            {stName.trim() && <p className="mt-1 text-sm text-mist">{existing ? `Using ${existing.displayName} from this group.` : 'A new name will be added to the group.'}</p>}
          </div>
          <div>
            <label className="flex min-h-12 items-center gap-3 text-lg">
              <input type="checkbox" checked={practice} disabled={small || unreleased} onChange={e => setPractice(e.target.checked)} className="h-5 w-5 accent-blood-bright" />
              Practice game (left out of stats)
            </label>
            {small && <p className="text-sm text-mist">Under 5 players isn&apos;t an official game size, so it&apos;s saved as practice.</p>}
            {unreleased && !small && <p className="text-sm text-mist">This script isn&apos;t released yet, so the game is saved as practice.</p>}
          </div>
          <div className="space-y-2">
            <ErrorText>{error}</ErrorText>
            <Button type="submit" disabled={!stName.trim() || !hasRoles || busy}>Create game</Button>
          </div>
        </div>
      </form>
    </Card>
  );
}
