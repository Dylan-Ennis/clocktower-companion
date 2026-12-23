'use client';

import { useCallback, useState } from 'react';
import { StorytellerThread } from '@/components/chat/StorytellerThread';
import { Button, Card, Select } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { getCharacter } from '@/lib/characters';
import { mixedScriptJinxes } from '@/lib/characters/abilities/jinxes';
import { api, storage } from '@/lib/client/api';
import type { Ruling } from '@/server/storytellerRulings';
import type { StCharacter, StSeat, StView } from './types';

type Act = (action: () => Promise<unknown>) => Promise<void>;

export function RulingsPanel({ view, act }: { view: StView; act: Act }) {
  const [seatId, setSeatId] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const seenKey = `cc_st_replies_${view.game.id}`;
  const [seen, setSeen] = useState(() => storage.get<Record<string, string>>(seenKey) ?? {});
  const markRead = useCallback((id: string) => {
    setSeen(previous => {
      if (previous[seatId] === id) return previous;
      const next = { ...previous, [seatId]: id };
      storage.set(seenKey, next);
      return next;
    });
  }, [seatId, seenKey]);
  const seat = view.seats.find(s => s.id === seatId);
  const state = view.storytellerRulings!;
  const unread = new Set(Object.keys(state.latestReplies).filter(id => state.latestReplies[id] !== seen[id]));
  const customRoster = new Set(view.game.customRoleIds);
  const jinxes = mixedScriptJinxes.filter(jinx => jinx.roles.every(id => customRoster.has(id)));
  const path = `/api/games/${view.game.id}/st`;
  const submit = (ruling: Ruling) => act(() => api(`${path}/rulings`, {
    method: 'POST', body: { ...ruling, phase: view.game.currentPhase },
  }));
  return (
    <Card>
      <h2 className="text-lg">Storyteller rulings</h2>
      <p className="mt-1 text-sm text-mist">Resolve abilities here and record the winner when the game ends.</p>
      {jinxes.length > 0 && (
        <details className="mt-3 rounded-lg border border-gold/25 p-3">
          <summary className="cursor-pointer text-gold">Role interactions (jinxes)</summary>
          <ul className="mt-2 space-y-2 text-sm text-mist">
            {jinxes.map(({ roles, note }) => (
              <li key={roles.join(':')}>
                <p className="font-semibold text-parchment">{roles.map(id => getCharacter(id).name).join(' and ')}</p>
                <p>{note}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
      <label className="mt-3 block text-sm">
        Player
        <Select aria-label="Player" value={seatId} onChange={event => { setSeatId(event.target.value); setChatOpen(false); }}>
          <option value="">Choose a player</option>
          {view.seats.map(s => <option key={s.id} value={s.id}>
            {s.seatNumber}. {s.displayName}{unread.has(s.id) ? ' · new message' : ''}
          </option>)}
        </Select>
      </label>
      {seat && <>
        <details className="mt-4 rounded-lg border border-gold/25 p-3" open={chatOpen} onToggle={event => setChatOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer text-gold">Private conversation</summary>
          {chatOpen && <div className="mt-3">
            <StorytellerThread key={seat.id} path={`${path}/storyteller`} seatId={seat.id} onRead={markRead} />
          </div>}
        </details>
        <SeatRulings key={`${seat.id}:${seat.currentCharacterId}:${seat.alignment}`} seat={seat} view={view}
          note={state.notes[seat.id] ?? ''} submit={submit} />
      </>}
    </Card>
  );
}

function RoleFields({ characters, characterId, setCharacter, alignment, setAlignment, label }: {
  characters: StCharacter[]; characterId: string; setCharacter: (id: string) => void;
  alignment: 'good' | 'evil'; setAlignment: (x: 'good' | 'evil') => void; label: string;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-sm">{label} character
        <Select value={characterId} onChange={event => setCharacter(event.target.value)}>
          <option value="">Choose a character</option>
          {characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
        </Select>
      </label>
      <label className="text-sm">{label} alignment
        <Select value={alignment} onChange={event => setAlignment(event.target.value === 'evil' ? 'evil' : 'good')}>
          <option value="good">Good</option>
          <option value="evil">Evil</option>
        </Select>
      </label>
    </div>
  );
}

function SeatRulings({ seat, view, note, submit }: {
  seat: StSeat; view: StView; note: string; submit: (ruling: Ruling) => Promise<void>;
}) {
  const confirm = useConfirm();
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const [characterId, setCharacter] = useState(seat.currentCharacterId ?? '');
  const [alignment, setAlignment] = useState(seat.alignment ?? 'good');
  const [soloRole, setSoloRole] = useState<{ characterId: string; alignment: 'good' | 'evil' } | null>(null);
  const [otherSeatId, setOtherSeatId] = useState('');
  const [otherCharacter, setOtherCharacter] = useState('');
  const [otherAlignment, setOtherAlignment] = useState<'good' | 'evil'>('good');
  const [sourceSeatId, setSourceSeatId] = useState('');
  const [cause, setCause] = useState<'ability' | 'demon_kill' | 'other' | 'execution'>(seat.travellerRole ? 'other' : 'execution');
  const [working, setWorking] = useState(false);
  const name = seat.displayName;
  const run = async (ruling: Ruling) => {
    if (working) return;
    setWorking(true);
    try { await submit(ruling); }
    finally { setWorking(false); }
  };
  const roleChanged = characterId !== seat.currentCharacterId || alignment !== seat.alignment || Boolean(otherSeatId);
  const didExecute = view.storytellerRulings!.executedSeatIds.includes(seat.id);
  const execute = async () => {
    if (!(await confirm(cause === 'execution' ? `Execute ${name}?` : `Mark ${name} dead?`))) return;
    const target = { seatId: seat.id, ...(sourceSeatId ? { sourceSeatId } : {}) };
    await run(cause === 'execution' ? { kind: 'execution', ...target } : { kind: 'death', ...target, cause });
  };

  return (
    <div className="grid gap-3">
      {!seat.travellerRole && <details className="rounded-lg border border-gold/25 p-3">
        <summary className="cursor-pointer text-gold">Character and alignment</summary>
        <div className="mt-3 grid gap-2">
          <RoleFields characters={view.characters} characterId={characterId} setCharacter={setCharacter}
            alignment={alignment} setAlignment={setAlignment} label={name} />
          <label className="text-sm">Change a second player
            <Select value={otherSeatId} onChange={event => {
              const other = view.seats.find(s => s.id === event.target.value);
              if (!other) {
                setOtherSeatId('');
                if (soloRole) {
                  setCharacter(soloRole.characterId);
                  setAlignment(soloRole.alignment);
                  setSoloRole(null);
                }
                return;
              }
              if (!otherSeatId) setSoloRole({ characterId, alignment });
              setOtherSeatId(other.id);
              setOtherCharacter(seat.currentCharacterId ?? '');
              setOtherAlignment(other.alignment ?? 'good');
              if (other.currentCharacterId) setCharacter(other.currentCharacterId);
            }}>
              <option value="">None</option>
              {view.seats.filter(s => s.id !== seat.id && !s.travellerRole).map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
            </Select>
          </label>
          {otherSeatId && <RoleFields characters={view.characters} characterId={otherCharacter} setCharacter={setOtherCharacter}
            alignment={otherAlignment} setAlignment={setOtherAlignment} label="Second player" />}
          <Button block={false} disabled={working || !roleChanged || !characterId || Boolean(otherSeatId && !otherCharacter)}
            onClick={async () => {
              if (!(await confirm('Save these changes and notify the affected players privately?'))) return;
              const changes = [{ seatId: seat.id, characterId, alignment }];
              if (otherSeatId) changes.push({ seatId: otherSeatId, characterId: otherCharacter, alignment: otherAlignment });
              await run({ kind: 'roles', changes });
            }}>Save role changes</Button>
        </div>
      </details>}
      <details className="rounded-lg border border-gold/25 p-3">
        <summary className="cursor-pointer text-gold">Death or execution</summary>
        <div className="mt-3 grid gap-2">
          <label className="text-sm">Outcome
            <Select value={cause} onChange={event => {
              const value = event.target.value;
              setCause(value === 'demon_kill' || value === 'ability' || value === 'other' ? value : 'execution');
            }}>
              {!seat.travellerRole && <option value="execution">Execution</option>}
              <option value="ability">Ability death</option>
              <option value="demon_kill">Demon kill</option>
              <option value="other">Other death</option>
            </Select>
          </label>
          <label className="text-sm">Source
            <Select value={sourceSeatId} onChange={event => setSourceSeatId(event.target.value)}>
              <option value="">Storyteller ruling</option>
              {view.seats.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
            </Select>
          </label>
          <Button block={false} disabled={working || (cause !== 'execution' && !seat.isAlive) || (cause === 'execution' && !!view.day?.executionDone)}
            onClick={execute}>{cause === 'execution' ? 'Record execution' : 'Record death'}</Button>
          {didExecute && <Button variant="ghost" block={false} disabled={working}
            onClick={() => run({ kind: 'undo_execution', seatId: seat.id })}>Undo Storyteller execution</Button>}
        </div>
      </details>
      <details className="rounded-lg border border-gold/25 p-3">
        <summary className="cursor-pointer text-gold">Grimoire reminder</summary>
        <label className="mt-3 block text-sm">Storyteller-only reminder
          <textarea className="mt-1 w-full rounded-lg border border-gold/30 bg-ink/70 p-3" maxLength={500} rows={2}
            value={draftNote ?? note} onChange={event => setDraftNote(event.target.value)} />
        </label>
        <Button block={false} disabled={working || draftNote === null || draftNote.trim() === note}
          onClick={() => run({ kind: 'note', seatId: seat.id, note: draftNote ?? note })}>Save reminder</Button>
      </details>
    </div>
  );
}
