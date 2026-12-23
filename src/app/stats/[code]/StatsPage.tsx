'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Card, ErrorText, Select, Sigil, teamStyle } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { api, ApiError } from '@/lib/client/api';
import type { AbilityOutcomeNames, AbilityOutcomeTotals } from '@/server/abilityOutcomes';

interface WinCount { games: number; goodWins: number; evilWins: number }
interface Stats {
  group: { name: string; groupCode: string };
  includePractice: boolean;
  isAdmin: boolean;
  totals: WinCount;
  byPlayerCount: ({ playerCount: number } & WinCount)[];
  byScript: ({ scriptId: string } & WinCount)[];
  byCharacter: { characterId: string; games: number; wins: number }[];
  byPlayer: { playerId: string; games: number; gamesAsGood: number; winsAsGood: number; gamesAsEvil: number; winsAsEvil: number; gamesAsStoryteller: number }[];
  players: Record<string, string>;
  characters: Record<string, { name: string; team: string }>;
  scripts: Record<string, string>;
  scriptId: string | null;
  availableScriptIds: string[];
  abilityOutcomes: AbilityOutcomeTotals;
  abilityOutcomeNames: AbilityOutcomeNames;
}

/** "{pct}% ({wins} of {games})", or "—" with no games. */
export function rate(wins: number, games: number): string {
  return games === 0 ? '—' : `${Math.round((wins / games) * 100)}% (${wins} of ${games})`;
}

export function StatsPage() {
  const { code } = useParams<{ code: string }>();
  const [stats, setStats] = useState<Stats | null>(null);
  const [practice, setPractice] = useState(false);
  const [script, setScript] = useState('');
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState('');

  // The latest request wins: a slow answer for an older toggle state is dropped.
  const latest = useRef(0);
  const load = useCallback(async (withPractice: boolean, scriptId: string) => {
    const mine = ++latest.current;
    try {
      const query = new URLSearchParams();
      if (withPractice) query.set('practice', '1');
      if (scriptId) query.set('script', scriptId);
      const qs = query.toString();
      const s = await api<Stats>(`/api/groups/${encodeURIComponent(code)}/stats${qs ? `?${qs}` : ''}`);
      if (mine !== latest.current) return;
      setStats(s);
      setError('');
    } catch (err) {
      if (mine !== latest.current) return;
      if (err instanceof ApiError && err.status === 404) setMissing(true);
      else setError(err instanceof ApiError ? err.message : 'Could not load the stats.');
    }
  }, [code]);

  useEffect(() => {
    const t = window.setTimeout(() => load(practice, script), 0);
    return () => window.clearTimeout(t);
  }, [load, practice, script]);

  if (missing) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <Sigil size={90} />
        <Card className="mt-6 w-full max-w-md">
          <p className="text-lg">No group with that code.</p>
          <Link href="/" className="mt-4 inline-block font-display text-gold underline-offset-4 hover:underline">Home</Link>
        </Card>
      </div>
    );
  }
  if (!stats) return <div className="flex flex-1 items-center justify-center"><Sigil size={100} /><ErrorText>{error}</ErrorText></div>;

  const { totals } = stats;
  const name = (id: string) => stats.players[id] ?? 'Someone';
  const scriptOptions = script && !stats.availableScriptIds.includes(script)
    ? [...stats.availableScriptIds, script]
    : stats.availableScriptIds;

  return (
    <div className="rise flex flex-col gap-5">
      <title>{`${stats.group.name} · Stats`}</title>
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-gold/20 pb-4">
        <div>
          <p className="font-display text-xs uppercase tracking-[0.3em] text-mist">Stats</p>
          <h1 className="text-3xl text-parchment">{stats.group.name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {stats.availableScriptIds.length > 1 || script !== '' ? (
            <Select aria-label="Script" value={script} onChange={e => setScript(e.target.value)}>
              <option value="">All scripts</option>
              {scriptOptions.map(id => <option key={id} value={id}>{stats.scripts[id] ?? id}</option>)}
            </Select>
          ) : null}
          <label className="flex min-h-12 items-center gap-2 text-mist">
            <input type="checkbox" className="h-5 w-5 accent-gold" checked={practice} onChange={e => setPractice(e.target.checked)} />
            Include practice games
          </label>
        </div>
      </header>
      <ErrorText>{error}</ErrorText>

      <div className="grid gap-3 sm:grid-cols-3">
        <Tile label="Games played" value={String(totals.games)} />
        <Tile label="Good wins" value={rate(totals.goodWins, totals.games)} tone="text-azure" />
        <Tile label="Evil wins" value={rate(totals.evilWins, totals.games)} tone="text-blood-bright" />
      </div>

      {totals.games === 0 ? (
        <Card><p className="text-center text-mist">No finished games yet.</p></Card>
      ) : (
        <>
          <Table title="By player count" head={['Players', 'Games', 'Good wins', 'Evil wins']}
            rows={stats.byPlayerCount.map(r => [r.playerCount, r.games, rate(r.goodWins, r.games), rate(r.evilWins, r.games)])} />
          <Table title="By script" head={['Script', 'Games', 'Good wins', 'Evil wins']}
            rows={stats.byScript.map(r => [stats.scripts[r.scriptId] ?? r.scriptId, r.games, rate(r.goodWins, r.games), rate(r.evilWins, r.games)])} />
          <Table title="By role" head={['Role', 'Games', 'Won']}
            rows={stats.byCharacter.map(r => {
              const c = stats.characters[r.characterId];
              return [<span key="n" className={`font-display ${teamStyle[c?.team ?? ''] ?? ''}`}>{c?.name ?? r.characterId}</span>, r.games, rate(r.wins, r.games)];
            })} />
          {stats.abilityOutcomes?.games > 0 && <AbilityOutcomes outcomes={stats.abilityOutcomes} names={stats.abilityOutcomeNames} />}
          <Table title="Players" head={['Player', 'Games', 'Won as good', 'Won as evil', 'Storyteller']}
            rows={stats.byPlayer.map(p => [name(p.playerId), p.games, rate(p.winsAsGood, p.gamesAsGood), rate(p.winsAsEvil, p.gamesAsEvil), p.gamesAsStoryteller])} />
        </>
      )}

      <Card>
        <h2 className="text-lg">All the data</h2>
        <p className="text-mist">Every finished game as CSV files, for Excel or Python. Text that looks like a formula starts with an apostrophe (&apos;), so spreadsheets don&apos;t run it.</p>
        <a href={`/api/groups/${encodeURIComponent(stats.group.groupCode)}/export`}
          className="mt-3 inline-flex min-h-12 items-center rounded-xl border border-gold/40 bg-dusk/60 px-5 font-display tracking-wider text-parchment hover:border-gold/80">
          Download all data (CSV)
        </a>
      </Card>

      {stats.isAdmin && <MergeCard stats={stats} onMerged={() => load(practice, script)} />}
    </div>
  );
}

function Tile({ label, value, tone = 'text-parchment' }: { label: string; value: string; tone?: string }) {
  return (
    <Card className="text-center">
      <p className="font-display text-xs uppercase tracking-[0.2em] text-mist">{label}</p>
      <p className={`mt-1 font-display text-2xl ${tone}`}>{value}</p>
    </Card>
  );
}

function AbilityOutcomes({ outcomes: a, names }: { outcomes: AbilityOutcomeTotals; names: AbilityOutcomeNames }) {
  const count = (n: number, singular: string, plural = `${singular}s`) => `${n} ${n === 1 ? singular : plural}`;
  return <Table title="Trouble Brewing ability outcomes" head={['Ability', 'Recorded outcomes']} rows={[
    [names.monk, `${count(a.monk_choices, 'choice')} · ${count(a.monk_protections, 'protection')} applied · ${count(a.monk_kills_blocked, 'kill')} stopped · ${count(a.monk_poisoned_choices, 'choice')} while poisoned`],
    [names.slayer, `${count(a.slayer_shots, 'shot')} from ${count(a.slayers_dealt, names.slayer)} · ${count(a.slayer_hits, 'hit')} · ${count(a.slayer_other_shots, 'shot')} by other roles`],
    [names.poisoner, `${count(a.poisons_applied, 'poison')} applied from ${count(a.poisoner_choices, 'choice')} · ${count(a.poisoned_actions_disabled, 'action')} disabled`],
    [names.virgin, count(a.virgin_executions, 'execution')],
    [names.ravenkeeper, `${count(a.ravenkeeper_readings, 'reading')} from ${count(a.ravenkeepers_dealt, names.ravenkeeper)} · ${a.ravenkeeper_true_readings} truthful`],
    [names.imp, count(a.imp_starpasses, 'role pass by self-kill', 'role passes by self-kill')],
    [names.scarletWoman, count(a.scarlet_woman_takeovers, 'takeover')],
  ]} />;
}

function Table({ title, head, rows }: { title: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <Card>
      <h2 className="text-lg">{title}</h2>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[28rem] text-left">
          <thead>
            <tr className="border-b border-gold/20 font-display text-xs uppercase tracking-widest text-mist">
              {head.map(h => <th key={h} className="py-2 pr-4 font-normal">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-gold/10 last:border-0">
                {r.map((cell, j) => <td key={j} className="py-2 pr-4">{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function MergeCard({ stats, onMerged }: { stats: Stats; onMerged: () => void }) {
  const confirm = useConfirm();
  const [from, setFrom] = useState('');
  const [keep, setKeep] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const people = Object.entries(stats.players).sort(([, a], [, b]) => a.localeCompare(b));

  async function merge() {
    const fromName = stats.players[from];
    const keepName = stats.players[keep];
    if (!(await confirm(`Merge "${fromName}" into "${keepName}"? All of ${fromName}'s games move to ${keepName}, and "${fromName}" is removed. This can't be undone.`))) return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/groups/${encodeURIComponent(stats.group.groupCode)}/merge`, { method: 'POST', body: { fromPlayerId: from, keepPlayerId: keep } });
      setFrom('');
      setKeep('');
      onMerged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not merge.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="text-lg">Merge two players</h2>
      <p className="text-mist">For one person who joined under two names. Their games move to the name you keep.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto] sm:items-center">
        <Select aria-label="Player to merge" value={from} onChange={e => setFrom(e.target.value)}>
          <option value="">Merge…</option>
          {people.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
        </Select>
        <span className="text-center text-mist">into</span>
        <Select aria-label="Player to keep" value={keep} onChange={e => setKeep(e.target.value)}>
          <option value="">…this player</option>
          {people.filter(([id]) => id !== from).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
        </Select>
        <Button block={false} variant="ghost" disabled={!from || !keep || from === keep || busy} onClick={merge}>Merge</Button>
      </div>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
