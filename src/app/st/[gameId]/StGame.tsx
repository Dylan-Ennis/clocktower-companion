'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button, Card, ErrorText, Label, Select, Sigil, teamLabel, teamStyle } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { CUSTOM_SCRIPT_ID, customCharacters, getScript, playableScriptIds } from '@/lib/characters';
import { suggestLunaticMinions } from '@/lib/characters/abilities/bmr/lunatic';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { api, ApiError, storage } from '@/lib/client/api';
import { clockOffset, steadyOffset } from '@/lib/client/countdown';
import { createSaveQueue, flushSaves } from '@/lib/client/saveQueue';
import { useDoorbell } from '@/lib/client/useDoorbell';
import { startInfoKindFor, type InfoDraft } from '@/lib/rules/info';
import { TEAM_INFO_MIN_PLAYERS } from '@/lib/rules/infoHelpers';
import { poolShortfall } from '@/lib/rules/pool';
import { canBeShown, shownTeamOf } from '@/lib/rules/setup';
import { shownCharacterOf, type SetupDraft } from '@/lib/rules/validateSetup';
import { CustomScriptPicker } from '../CustomScriptPicker';
import { DayPanel } from './DayPanel';
import { ChatPanel, useChatFeed } from '@/components/chat/ChatPanel';
import { DrawPool, useDrawPool } from './DrawPool';
import { EndGamePanel } from './EndGamePanel';
import { showsWhoSawRole } from './grimoire';
import { LobbyPlayers } from './LobbyPlayers';
import { NightPanel } from './NightPanel';
import { OverrideBox, SetupLifePanel } from './OverridePanel';
import { PlayingPlayers } from './PlayingPlayers';
import { TravellerAbilitiesPanel } from './TravellerAbilitiesPanel';
import { RulingsPanel } from './RulingsPanel';
import { swFor, takeoverLabel } from './scarlet';
import { conditionLabel } from './words';
import type { StCharacter, StSeat, StView } from './types';

const POLL_MS = 3000;
const noopSubscribe = () => () => {};
const TEAMS = ['townsfolk', 'outsider', 'minion', 'demon'] as const;
const SCRIPT_IDS = playableScriptIds(process.env.NEXT_PUBLIC_ALLOW_UNRELEASED_SCRIPTS === '1');

export function StGame() {
  const { gameId } = useParams<{ gameId: string }>();
  const [view, setView] = useState<StView | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState('');
  // Two failed refreshes in a row means the connection is gone: say so until one works.
  const failures = useRef(0);
  const [offline, setOffline] = useState(false);
  // The gap to the server's clock, measured as each answer arrives (for the day timer).
  const [offsetMs, setOffsetMs] = useState<number | null>(null);

  // An answer older than one already shown is dropped: a poll that started before a save and
  // lands after it never puts the old state back. (Slow answers still show, in order.)
  const asked = useRef(0);
  const shown = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const v = await api<StView>(`/api/games/${gameId}/st`);
      if (mine < shown.current) return;
      shown.current = mine;
      setView(v);
      const measured = clockOffset(v.game.now, Date.now());
      setOffsetMs(inUse => steadyOffset(inUse, measured));
      failures.current = 0;
      setOffline(false);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) setForbidden(true);
      else if (++failures.current >= 2) setOffline(true);
    }
  }, [gameId]);

  useEffect(() => {
    // A secret Storyteller link (/st/<id>#<code>) opens the grimoire on this device.
    const code = window.location.hash.slice(1);
    const claim = code
      ? api(`/api/games/${gameId}/st/claim`, { method: 'POST', body: { stCode: code } })
          .catch(() => {})
          .finally(() => window.history.replaceState(null, '', window.location.pathname))
      : Promise.resolve();
    const first = window.setTimeout(() => { claim.then(refresh); }, 0);
    const id = window.setInterval(refresh, POLL_MS);
    return () => { window.clearTimeout(first); window.clearInterval(id); };
  }, [refresh, gameId]);

  useDoorbell(view?.game.channelKey, refresh);

  const act = useCallback(async (fn: () => Promise<unknown>) => {
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? [err.message, ...err.details].join(' · ') : 'Something went wrong.');
    }
    await refresh();
  }, [refresh]);

  if (forbidden) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <Sigil size={90} />
        <Card className="mt-6 w-full max-w-md">
          <p className="text-lg">This device isn&apos;t the Storyteller for that game.</p>
          <Link href="/st" className="mt-4 inline-block font-display text-gold underline-offset-4 hover:underline">Storyteller home</Link>
        </Card>
      </div>
    );
  }
  if (!view) return <div className="flex flex-1 items-center justify-center"><Sigil size={100} /></div>;

  const { game, seats } = view;
  const preGame = game.status === 'lobby' || game.status === 'setup';

  return (
    <div className="rise flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-gold/20 pb-4">
        <div>
          <p className="font-display text-xs uppercase tracking-[0.3em] text-mist">Room code</p>
          <p className="font-display text-5xl tracking-[0.25em] text-gold">{game.roomCode}</p>
          <JoinHint roomCode={game.roomCode} />
        </div>
        <div className="text-right">
          <Link href="/st" className="mb-2 inline-flex min-h-10 items-center rounded-full border border-gold/40 px-4 font-display text-sm tracking-wider text-gold hover:border-gold">Home</Link>
          <br />
          <StatusChip status={game.status} phase={game.currentPhase} practice={game.isPractice} />
          <p className="mt-2 text-mist">
            {seats.length - (game.travellerCount ?? 0)} / {game.playerCount} seated
            {!!game.travellerCount && ` · ${game.travellerCount} ${game.travellerCount === 1 ? 'Traveller' : 'Travellers'}`}
          </p>
        </div>
      </header>

      {offline && (
        <p role="status" className="rounded-lg border border-ember/60 bg-ember/15 px-3 py-2 text-parchment">
          Connection lost — retrying…
        </p>
      )}
      <ErrorText>{error}</ErrorText>

      {preGame ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="grid min-w-0 gap-5">
            <LobbyScriptPicker key={`${game.scriptId}:${game.customRoleIds?.join(',') ?? ''}`} game={game} act={act} />
            <LobbyPlayers view={view} act={act} />
            <SetupLifePanel view={view} act={act} />
          </div>
          <SetupPanel key={`${game.scriptId}:${game.playerCount}:${game.customRoleIds?.join(',') ?? ''}`} view={view} act={act} />
        </div>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="grid min-w-0 gap-5">
            <EndGamePanel view={view} act={act} />
            {game.status === 'in_progress' && <TravellerAbilitiesPanel view={view} act={act} />}
            {view.night && <NightPanel view={view} act={act} />}
            {view.day && <DayPanel view={view} act={act} offsetMs={offsetMs ?? 0} />}
            {view.storytellerRulings && <RulingsPanel view={view} act={act} />}
            {game.playMode === 'online' && game.status === 'in_progress' && (
              <Card>
                <h2 className="text-lg">Town square</h2>
                <p className="mb-2 text-sm text-mist">Everyone reads this. You never see what is said in private chats, only that they happen.</p>
                <StChat view={view} />
              </Card>
            )}
          </div>
          <aside aria-label="Grimoire and players" className="grid min-w-0 gap-5">
            <Grimoire view={view} act={act} />
            {game.status === 'in_progress' && <PlayingPlayers view={view} act={act} />}
          </aside>
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        <TableLink roomCode={game.roomCode} />
        <DeviceLink gameId={game.id} />
      </div>
    </div>
  );
}

function LobbyScriptPicker({ game, act }: { game: StView['game']; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [scriptId, setScriptId] = useState(game.scriptId);
  const [customRoleIds, setCustomRoleIds] = useState(game.customRoleIds ?? []);
  const [saving, setSaving] = useState(false);
  const scriptIds = SCRIPT_IDS.includes(game.scriptId) ? SCRIPT_IDS : [game.scriptId, ...SCRIPT_IDS];
  const custom = scriptId === CUSTOM_SCRIPT_ID;
  const hasRoles = !custom || customCharacters.some(role => customRoleIds.includes(role.id));
  const changed = scriptId !== game.scriptId
    || (custom && [...customRoleIds].sort().join(',') !== game.customRoleIds?.join(','));

  async function changeScript() {
    setSaving(true);
    try {
      await act(async () => {
        await flushSaves();
        await api(`/api/games/${game.id}/st/script`, {
          method: 'POST', body: { scriptId, ...(custom ? { customRoleIds } : {}) },
        });
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <div className="grid max-w-xl gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div>
          <Label htmlFor="lobby-script">Game script</Label>
          <Select id="lobby-script" aria-describedby="lobby-script-note" value={scriptId} disabled={saving}
            onChange={event => setScriptId(event.target.value)}>
            {scriptIds.map(id => <option key={id} value={id}>{getScript(id).name}</option>)}
          </Select>
        </div>
        <Button variant="ghost" block={false} disabled={saving || !hasRoles || !changed} onClick={changeScript}>
          {saving ? 'Saving…' : custom && scriptId === game.scriptId ? 'Save roles' : 'Change script'}
        </Button>
      </div>
      <p id="lobby-script-note" className="mt-2 text-sm text-mist">
        {custom ? 'Saving a new roster clears the current character setup.' : 'Changing scripts clears the current character setup.'}
      </p>
      {custom && (
        <div className="mt-3">
          <CustomScriptPicker selected={customRoleIds} onSelect={setCustomRoleIds} disabled={saving} />
        </div>
      )}
    </Card>
  );
}

function JoinHint({ roomCode }: { roomCode: string }) {
  const origin = useSyncExternalStore(noopSubscribe, () => window.location.host, () => '');
  return <p className="mt-1 text-mist">Players open <span className="text-parchment">{origin || 'this site'}/join</span> and enter <span className="text-parchment">{roomCode}</span>.</p>;
}

/** Where to point a TV: the table everyone may see. Safe to show to the whole room. */
function TableLink({ roomCode }: { roomCode: string }) {
  const origin = useSyncExternalStore(noopSubscribe, () => window.location.origin, () => '');
  return (
    <Card>
      <h2 className="text-base">Table screen</h2>
      <p className="text-sm text-mist">For a TV or shared screen. Shows no characters.</p>
      <p className="mt-2 break-all rounded-lg bg-ink/70 p-3 font-mono text-sm">{`${origin}/table/${roomCode}`}</p>
    </Card>
  );
}

/** The secret link that opens this grimoire on another device. Only shown on the device that created the game. */
function DeviceLink({ gameId }: { gameId: string }) {
  const stCode = useSyncExternalStore(
    noopSubscribe,
    () => storage.get<{ gameId: string; stCode?: string }[]>('cc_st_games')?.find(g => g.gameId === gameId)?.stCode ?? '',
    () => '',
  );
  const origin = useSyncExternalStore(noopSubscribe, () => window.location.origin, () => '');
  const [shown, setShown] = useState(false);
  if (!stCode) return null;
  return (
    <Card>
      <h2 className="text-base">Open on another device</h2>
      <p className="text-sm text-mist">Anyone with this link can see the grimoire. Keep it to yourself.</p>
      {shown ? (
        <p className="mt-2 break-all rounded-lg bg-ink/70 p-3 font-mono text-sm">{`${origin}/st/${gameId}#${stCode}`}</p>
      ) : (
        <Button variant="ghost" block={false} className="mt-3" onClick={() => setShown(true)}>Show secret link</Button>
      )}
    </Card>
  );
}

function StatusChip({ status, phase, practice }: { status: string; phase: string | null; practice: boolean }) {
  const label = status === 'in_progress' ? (phase?.startsWith('N') ? `Night ${phase.slice(1)}` : `Day ${phase?.slice(1)}`) : status === 'ended' ? 'Ended' : 'Lobby';
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-gold/40 bg-dusk/70 px-3 py-1 font-display text-sm tracking-widest">
      {label}{practice && <span className="text-mist">· practice</span>}
    </span>
  );
}

function CharacterSelect({ value, onChange, characters, label, filter, allowEmpty = true }: {
  value: string; onChange: (id: string) => void; characters: StCharacter[]; label: string; filter?: (c: StCharacter) => boolean; allowEmpty?: boolean;
}) {
  return (
    <Select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
      {allowEmpty && <option value="">—</option>}
      {TEAMS.map(team => {
        const options = characters.filter(c => c.team === team && (!filter || filter(c)));
        if (!options.length) return null;
        return (
          <optgroup key={team} label={teamLabel[team]}>
            {options.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </optgroup>
        );
      })}
    </Select>
  );
}

type LunaticChoices = { seatId: string; minionSeatIds?: string[]; bluffOverrides?: Partial<Record<number, string>> };

function SetupPanel({ view, act }: { view: StView; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const confirm = useConfirm();
  const { game, seats, characters } = view;
  const missingPlayers = game.playerCount - seats.length;
  const byId = useMemo(() => new Map(characters.map(c => [c.id, c])), [characters]);
  const [draft, setDraft] = useState<SetupDraft>(() => view.setupDraft ?? {
    scriptId: game.scriptId,
    characterIds: Array.from({ length: game.playerCount }, (_, index) =>
      seats.find(seat => seat.seatNumber === index + 1)?.currentCharacterId ?? ''),
    drunkShownCharacterId: view.setup?.drunkShownCharacterId ?? null,
    ...(game.customRoleIds ? {
      drunkShownCharacterId: seats.find(seat => shownTeamOf(seat.currentCharacterId ?? '') === 'townsfolk')?.drunkShownCharacterId ?? null,
      lunaticShownCharacterId: seats.find(seat => shownTeamOf(seat.currentCharacterId ?? '') === 'demon')?.drunkShownCharacterId ?? null,
    } : {}),
    bluffs: (view.setup?.bluffs ?? [null, null, null]).map(id => id ?? ''),
    redHerringSeatNumber: seats.find(seat => seat.id === view.setup?.redHerringSeatId)?.seatNumber ?? null,
  });
  const draftBody = JSON.stringify(draft);
  const [savedDraft, setSavedDraft] = useState<string | null>(draftBody);
  const [edited, setEdited] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [draftQueue] = useState(() => createSaveQueue(async body => {
    setSavedDraft(null);
    try {
      await api(`/api/games/${game.id}/st/setup-draft`, { method: 'POST', body: JSON.parse(body) });
      setSavedDraft(body);
      setDraftError('');
    } catch (error) {
      setDraftError(error instanceof ApiError ? error.message : 'Could not save the character setup.');
      throw error;
    }
  }));
  useEffect(() => {
    if (edited) draftQueue.want(draftBody);
  }, [draftBody, draftQueue, edited]);

  function editDraft(change: (current: SetupDraft) => SetupDraft) {
    setDraft(change);
    setEdited(true);
  }

  const [lunaticChoices, setLunaticChoices] = useState<LunaticChoices | null>(null);
  const seatsByNumber = new Map(seats.map(seat => [seat.seatNumber, seat]));
  const slots = draft.characterIds.map((characterId, index) => ({
    seatNumber: index + 1, seat: seatsByNumber.get(index + 1), characterId,
  }));
  const bluffs = [0, 1, 2].map(index => draft.bluffs[index] ?? '');
  const inPlay = new Set(draft.characterIds.filter(Boolean));
  const shownRoles = characters.flatMap(role => {
    const team = inPlay.has(role.id) ? shownTeamOf(role.id) : undefined;
    return team ? [{ role, team, label: `Shown ${teamLabel[team]}` }] : [];
  });
  const lunatic = slots.find(slot => shownTeamOf(slot.characterId) === 'demon');
  const lunaticSeatId = !missingPlayers && lunatic && game.playerCount >= TEAM_INFO_MIN_PLAYERS
    && startInfoKindFor(lunatic.characterId) ? lunatic.seat?.id : undefined;
  const fakeInfoName = lunatic && byId.get(lunatic.characterId)?.name;
  const choices = lunaticSeatId && lunaticChoices?.seatId === lunaticSeatId ? lunaticChoices : null;
  const assignedTeams = slots.flatMap(slot => {
    const team = byId.get(slot.characterId)?.team;
    return team && slot.seat ? [{ seatId: slot.seat.id, team }] : [];
  });
  const suggestedMinions = lunaticSeatId ? suggestLunaticMinions(assignedTeams, lunaticSeatId, `${game.id}:N1`) : [];
  const editedMinions = choices?.minionSeatIds?.length === suggestedMinions.length ? choices.minionSeatIds : undefined;
  const fakeMinions = editedMinions ?? suggestedMinions;
  const bluffOverrides = choices?.bluffOverrides ?? {};
  const explicitBluffs = new Set(Object.values(bluffOverrides));
  // An override can claim a real bluff from another slot. Leave room there for an unused real bluff.
  const bluffSlots = bluffs.map((id, i) => bluffOverrides[i] || (id && explicitBluffs.has(id) ? undefined : id));
  const unusedBluffs = [...new Set(bluffs)].filter(id => id && !bluffSlots.includes(id));
  const fakeBluffs = bluffSlots.map(id => id ?? unusedBluffs.shift() ?? '');
  const hasEditedFakeInfo = editedMinions !== undefined || fakeBluffs.some((id, i) => id !== bluffs[i]);
  // "Draw from the bag" deals from the characters the Storyteller ticked (all of them, at first).
  const pool = useDrawPool(characters, game.customRoleIds ? game.id : undefined);
  const [choosing, setChoosing] = useState(false);
  const short = poolShortfall(characters, game.playerCount, pool.ticked);

  async function draw() {
    const r = await api<Pick<SetupDraft, 'characterIds' | 'drunkShownCharacterId' | 'lunaticShownCharacterId'>>(`/api/games/${game.id}/st/draw`, {
      method: 'POST',
      body: pool.narrowed ? { pool: pool.ticked } : undefined,
    });
    editDraft(current => ({
      ...current, characterIds: r.characterIds, drunkShownCharacterId: r.drunkShownCharacterId,
      ...(r.lunaticShownCharacterId === undefined ? {} : { lunaticShownCharacterId: r.lunaticShownCharacterId }),
    }));
    setLunaticChoices(null);
  }

  /**
   * Saves the setup, asks, then starts. An invalid setup is refused with its reasons before
   * anyone is asked, and nothing starts.
   */
  async function start() {
    await act(async () => {
      if (edited) draftQueue.want(draftBody);
      await flushSaves();
      await api(`/api/games/${game.id}/st/setup`, {
        method: 'POST',
        body: {
          draft,
          // The ticked characters, as the draw used them; none while the whole script is ticked.
          pool: pool.narrowed ? pool.ticked : null,
        },
      });
      if (!(await confirm('Start the game? Every phone will show "Tap to reveal" for its role.', 'Start'))) return;
      const fakeDemonInfo: Record<string, InfoDraft> | undefined = lunaticSeatId && hasEditedFakeInfo
        ? { [lunaticSeatId]: { type: 'demon_info', minionSeatIds: fakeMinions, bluffIds: fakeBluffs } }
        : undefined;
      await api(`/api/games/${game.id}/st/start`, { method: 'POST', body: fakeDemonInfo ? { fakeDemonInfo } : undefined });
    });
  }

  const redHerringCharacter = characters.find(c => moduleOrNull(c.id)?.needsRedHerring
    && (inPlay.has(c.id) || shownRoles.some(({ role }) => shownCharacterOf(role.id, draft) === c.id)));
  const counts = TEAMS.map(t => [t, [...inPlay].filter(id => byId.get(id)?.team === t).length] as const);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg">Setup</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" block={false} aria-expanded={choosing} onClick={() => setChoosing(c => !c)}>Choose the pool</Button>
          <Button variant="ghost" block={false} disabled={short.length > 0} onClick={() => act(draw)}>Draw from the bag</Button>
        </div>
      </div>
      {missingPlayers > 0 && (
        <p className="mt-2 text-sm text-mist">Waiting for {missingPlayers} more {missingPlayers === 1 ? 'player' : 'players'} to join.</p>
      )}
      {pool.narrowed && <p className="mt-1 text-sm text-mist">Drawing from {pool.ticked.length} of {pool.total} characters</p>}
      {short.length > 0 && (
        <ul className="mt-1 text-sm text-ember">
          {short.map(line => <li key={line}>{line}</li>)}
        </ul>
      )}
      {choosing && <DrawPool characters={characters} playerCount={game.playerCount} pool={pool} />}
      <p className="mt-1 text-sm text-mist">
        {counts.map(([t, n]) => <span key={t} className={`mr-3 ${teamStyle[t]}`}>{teamLabel[t]} {n}</span>)}
      </p>
      <ul className="mt-3 flex flex-col gap-2">
        {slots.map(({ seatNumber, seat, characterId }) => (
          <li key={seatNumber} className="grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1.3fr)] items-center gap-2">
            <span className="text-center font-display text-gold">{seatNumber}</span>
            {seat ? <span className="truncate">{seat.displayName}</span> : <span className="text-mist">Open seat</span>}
            <CharacterSelect label={`Character for ${seat?.displayName ?? `seat ${seatNumber}`}`} characters={characters} value={characterId}
              onChange={id => editDraft(current => ({ ...current,
                characterIds: current.characterIds.map((choice, index) => (index + 1 === seatNumber ? id : choice)),
              }))} />
          </li>
        ))}
      </ul>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        {shownRoles.map(({ role, team, label }) => (
          <div key={role.id}>
            <p className="mb-1 font-display text-xs uppercase tracking-[0.2em] text-gold">{label}</p>
            <CharacterSelect label={label} characters={characters} value={shownCharacterOf(role.id, draft) ?? ''}
              filter={c => canBeShown(team, c, inPlay)}
              onChange={id => editDraft(current => ({
                ...current, [game.customRoleIds && team === 'demon' ? 'lunaticShownCharacterId' : 'drunkShownCharacterId']: id || null,
              }))} />
          </div>
        ))}
        {redHerringCharacter && (
          <div>
            <p className="mb-1 font-display text-xs uppercase tracking-[0.2em] text-gold">{redHerringCharacter.name} red herring</p>
            <Select aria-label="Red herring" value={draft.redHerringSeatNumber ?? ''}
              onChange={event => {
                const redHerringSeatNumber = Number(event.target.value) || null;
                editDraft(current => ({ ...current, redHerringSeatNumber }));
              }}>
              <option value="">—</option>
              {slots.filter(slot => byId.get(slot.characterId)?.defaultAlignment === 'good').map(({ seatNumber, seat }) => (
                <option key={seatNumber} value={seatNumber}>{seat?.displayName ?? `Seat ${seatNumber}`}</option>
              ))}
            </Select>
          </div>
        )}
        {game.playerCount >= TEAM_INFO_MIN_PLAYERS && (
          <div className="sm:col-span-2">
            <p className="mb-1 font-display text-xs uppercase tracking-[0.2em] text-gold">Demon bluffs</p>
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map(i => (
                <CharacterSelect key={i} label={`Bluff ${i + 1}`} characters={characters} value={bluffs[i] ?? ''}
                  filter={c => c.defaultAlignment === 'good' && !inPlay.has(c.id)}
                  onChange={id => editDraft(current => ({ ...current,
                    bluffs: [0, 1, 2].map(index => index === i ? id : current.bluffs[index] ?? ''),
                  }))} />
              ))}
            </div>
          </div>
        )}
        {lunaticSeatId && fakeInfoName && (
          <fieldset className="sm:col-span-2">
            <legend className="mb-1 font-display text-xs uppercase tracking-[0.2em] text-gold">{fakeInfoName}&apos;s fake Demon info</legend>
            {fakeMinions.length > 0 && (
              <div className="mb-2 grid grid-cols-3 gap-2">
                {fakeMinions.map((id, i) => (
                  <Select key={i} aria-label={`${fakeInfoName} Minion ${i + 1}`} value={id}
                    onChange={e => setLunaticChoices({ ...choices, seatId: lunaticSeatId,
                      minionSeatIds: fakeMinions.map((x, j) => j === i ? e.target.value : x) })}>
                    {seats.filter(s => s.id !== lunaticSeatId && (s.id === id || !fakeMinions.includes(s.id)))
                      .map(s => <option key={s.id} value={s.id}>{s.seatNumber}. {s.displayName}</option>)}
                  </Select>
                ))}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              {fakeBluffs.map((id, i) => (
                <CharacterSelect key={i} label={`${fakeInfoName} bluff ${i + 1}`} characters={characters} value={id}
                  filter={c => c.defaultAlignment === 'good' && (c.id === id || !fakeBluffs.includes(c.id))}
                  onChange={characterId => setLunaticChoices({ ...choices, seatId: lunaticSeatId,
                    bluffOverrides: { ...bluffOverrides, [i]: characterId && characterId !== bluffs[i] ? characterId : undefined } })} />
              ))}
            </div>
            {hasEditedFakeInfo && (
              <Button className="mt-2" variant="ghost" block={false} onClick={() => setLunaticChoices(null)}>Use suggested info</Button>
            )}
          </fieldset>
        )}
      </div>

      {edited && !draftError && (
        <p className="mt-4 text-sm text-mist" role="status">{draftBody === savedDraft ? 'Character setup saved' : 'Saving character setup…'}</p>
      )}
      {draftError && (
        <>
          <ErrorText>{draftError}</ErrorText>
          <Button variant="ghost" block={false} className="mt-2" onClick={() => {
            draftQueue.forget();
            draftQueue.want(draftBody);
          }}>Retry save</Button>
        </>
      )}
      <Button className="mt-6" disabled={missingPlayers > 0} onClick={start}>Start the game</Button>
    </Card>
  );
}

function Grimoire({ view, act }: { view: StView; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const confirm = useConfirm();
  const byId = new Map(view.characters.map(c => [c.id, c]));
  const conditions = view.day?.conditions ?? view.night?.conditions ?? {};
  const revealed = view.seats.filter(s => s.revealedRole).length;
  // Who has seen their role matters only while roles are handed out (night 1).
  const showSeen = showsWhoSawRole(view.game.status, view.game.currentPhase);
  const chip = 'min-h-11 rounded-full border border-gold/25 px-3 text-sm text-mist hover:border-gold/60 hover:text-parchment';
  // "Mark dead" by day asks how they died, inside the seat's own card.
  const [marking, setMarking] = useState<string | null>(null);
  const [overriding, setOverriding] = useState<string | null>(null);
  const [swTakes, setSwTakes] = useState(true);
  const automatic = view.game.scriptId === 'trouble-brewing';
  const post = (path: string, body: unknown) => api(`/api/games/${view.game.id}/st/${path}`, { method: 'POST', body });
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg">Grimoire</h2>
        {showSeen && (
          <p className={revealed === view.seats.length ? 'text-mist' : 'text-ember'}>{revealed} / {view.seats.length} have seen their role</p>
        )}
      </div>
      <ul className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
        {view.seats.map((s: StSeat) => {
          const c = s.currentCharacterId ? byId.get(s.currentCharacterId) : undefined;
          const shown = s.drunkShownCharacterId ? byId.get(s.drunkShownCharacterId) : undefined;
          const borrowed = s.abilityCharacterId ? byId.get(s.abilityCharacterId) : undefined;
          const note = view.storytellerRulings?.notes[s.id];
          // The only screen that knows of a player who looks dead but isn't. The table treats them as dead, ghost vote and all.
          const votesAsDead = !s.isAlive || s.looksDead;
          return (
            <li key={s.id} className={`rounded-xl border p-3 ${overriding === s.id ? 'col-span-full ' : ''}${s.isAlive ? 'border-gold/20 bg-dusk/50' : 'border-mist/15 bg-ink/40'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-baseline gap-2 text-lg">
                  <span className="font-display text-gold">{s.seatNumber}</span>
                  <span className={`truncate ${s.isAlive ? '' : 'text-mist line-through decoration-blood-bright/70'}`}>{s.displayName}</span>
                </span>
                {!s.isAlive ? (
                  <span className="shrink-0 rounded-full bg-blood/30 px-2 text-sm text-blood-bright">† dead</span>
                ) : s.looksDead ? (
                  <span className="shrink-0 rounded-full bg-ember/20 px-2 text-sm text-ember">alive (looks dead)</span>
                ) : showSeen && (
                  <span className={`shrink-0 rounded-full px-2 text-sm ${s.revealedRole ? 'bg-dusk text-mist' : 'bg-ember/20 text-ember'}`}>
                    {s.revealedRole ? '✓ seen' : 'not seen'}
                  </span>
                )}
              </div>
              <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <span className={`min-w-0 font-display [overflow-wrap:anywhere] ${s.travellerRole ? teamStyle.traveller : c ? teamStyle[c.team] : ''}`}>{s.travellerRole ?? c?.name ?? '—'}</span>
                {s.travellerRole && <span className="text-sm text-mist">Traveller · {s.alignment}</span>}
                {c && <span className="text-sm text-mist">{teamLabel[c.team]}</span>}
                {c && s.alignment && s.alignment !== c.defaultAlignment && <span className="text-sm text-ember">now {s.alignment}</span>}
                {shown && <span className="basis-full text-sm text-mist">(thinks {shown.name})</span>}
                {borrowed && <span className="basis-full text-sm text-gold">Ability · {borrowed.name}</span>}
                {s.retainedBy && <span className="basis-full text-sm text-gold">Keeps ability</span>}
                {s.goodTwin && (
                  <span className={`basis-full text-sm ${s.goodTwin.current ? 'text-gold' : 'text-mist'}`}>
                    {s.goodTwin.current ? 'Good twin · paired with' : 'Was the good twin · with'} {view.seats.find(o => o.id === s.goodTwin!.withSeatId)?.displayName ?? '?'}
                  </span>
                )}
                {conditions[s.id]?.map(x => (
                  <span key={`${x.kind}-${x.by}`} className="rounded-full border border-ember/60 bg-ember/30 px-3 py-0.5 text-sm text-parchment">{conditionLabel(x, s.id, { charName: id => byId.get(id)?.name ?? id })}</span>
                ))}
              </p>
              {view.storytellerRulings && s.deathChoice && (
                <DeathEffect key={s.deathChoice.deathId + ':' + s.deathChoice.targetSeatId} seat={s} view={view}
                  save={targetSeatId => act(() => post('rulings', { kind: 'death_effect', phase: view.game.currentPhase, seatId: s.id, targetSeatId }))} />
              )}
              {note && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-mist">{note}</p>}
              {view.game.status === 'in_progress' && <div className="mt-2 flex flex-wrap gap-2">
                {votesAsDead && (
                  <button className={chip}
                    onClick={() => act(() => api(`/api/games/${view.game.id}/st/ghost-vote`, { method: 'POST', body: { seatId: s.id, used: !s.ghostVoteUsed } }))}>
                    Ghost vote: {s.ghostVoteUsed ? 'used' : 'ready'}
                  </button>
                )}
                <button className={chip}
                  onClick={() => act(() => api(`/api/games/${view.game.id}/st/resend-role`, { method: 'POST', body: { seatId: s.id } }))}>
                  Re-send role
                </button>
                {s.isAlive && (
                  <button className={chip} aria-label={`Mark ${s.displayName} dead`}
                    onClick={async () => {
                      if (view.day) { setSwTakes(true); setMarking(marking === s.id ? null : s.id); return; }
                      // By night there is nothing to ask: the Demon's own kill is confirmed in the night list.
                      if (await confirm(`Mark ${s.displayName} dead? The table and the phones show it at dawn.`)) {
                        act(() => post('death', { seatId: s.id, scarletWomanTakesOver: false, demonKill: false }));
                      }
                    }}>
                    Mark dead
                  </button>
                )}
                {s.undoableDeathId && (
                  <button className={chip} aria-label={`Undo ${s.displayName}'s death`}
                    onClick={() => act(() => post('death-undo', { deathId: s.undoableDeathId }))}>
                    Undo death
                  </button>
                )}
                {s.released ? <span className="self-center text-sm text-ember">seat released</span> : (
                  <button className={chip}
                    onClick={async () => {
                      if (await confirm(`Release ${s.displayName}'s seat? They rejoin with the room code from any phone.`)) {
                        act(() => api(`/api/games/${view.game.id}/st/seats?seatId=${s.id}`, { method: 'DELETE' }));
                      }
                    }}>
                    Release seat
                  </button>
                )}
                <button className={chip} aria-label={`Override ${s.displayName}`} aria-expanded={overriding === s.id}
                  onClick={() => setOverriding(overriding === s.id ? null : s.id)}>
                  {overriding === s.id ? 'Close override' : 'Override'}
                </button>
              </div>}
              {view.game.status === 'in_progress' && overriding === s.id && <OverrideBox seat={s} view={view} act={act} />}
              {view.day && s.isAlive && marking === s.id && (() => {
                const swSeatId = swFor(view, s.id);
                const mark = (demonKill: boolean) => {
                  setMarking(null);
                  act(() => post('death', { seatId: s.id, scarletWomanTakesOver: swSeatId !== null && (automatic || swTakes), demonKill }));
                };
                return (
                  <div className="mt-2 rounded-lg border border-blood-bright/40 bg-blood/10 p-3">
                    <p>How did they die?</p>
                    {swSeatId && (
                      <label className="mt-1 flex min-h-12 items-center gap-2 text-sm">
                        <input type="checkbox" className="h-5 w-5 accent-gold" disabled={automatic} checked={automatic || swTakes} onChange={e => setSwTakes(e.target.checked)} />
                        {takeoverLabel(view, swSeatId, s.id)}
                      </label>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button className={chip} onClick={() => mark(true)}>The Demon, last night</button>
                      <button className={chip} onClick={() => mark(false)}>Another way</button>
                      <button className={chip} onClick={() => setMarking(null)}>Cancel</button>
                    </div>
                  </div>
                );
              })()}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function DeathEffect({ seat, view, save }: { seat: StSeat; view: StView; save: (target: string | null) => Promise<void> }) {
  const choice = seat.deathChoice!;
  const [target, setTarget] = useState(choice.targetSeatId ?? '');
  const [saving, setSaving] = useState(false);
  const label = choice.effect === 'poisoned' ? 'Poison neighbour' : `Make ${choice.effect}`;
  return (
    <div className="mt-2 grid gap-2 rounded-lg border border-gold/30 p-2">
      <label className="text-sm text-gold">
        {label}
        <Select value={target} disabled={saving} onChange={event => setTarget(event.target.value)}>
          <option value="">No effect</option>
          {choice.targets.map(id => <option key={id} value={id}>{view.seats.find(s => s.id === id)?.displayName}</option>)}
        </Select>
      </label>
      <Button block={false} disabled={saving || target === (choice.targetSeatId ?? '')} onClick={async () => {
        setSaving(true);
        try { await save(target || null); } finally { setSaving(false); }
      }}>Save effect</Button>
    </div>
  );
}

/** The town square on the Storyteller's screen; fetched again whenever the grimoire refreshes. */
function StChat({ view }: { view: StView }) {
  const endpoint = `/api/games/${view.game.id}/st/chat`;
  const feed = useChatFeed(endpoint, view);
  return (
    <ChatPanel endpoint={endpoint} feed={feed} seats={view.seats.map(s => ({ seatNumber: s.seatNumber, name: s.displayName }))}
      mySeatNumber={null} canWrite closedNote="" compact />
  );
}
