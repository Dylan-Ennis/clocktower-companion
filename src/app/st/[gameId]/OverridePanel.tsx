'use client';

import { useState, type ReactNode } from 'react';
import { Button, Card, Select } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { HAND_CONDITIONS, type HandCondition } from '@/lib/characters/abilities/effects';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { api } from '@/lib/client/api';
import { shownTeamOf } from '@/lib/rules/setup';
import type { Override } from '@/server/overrides';
import type { StSeat, StView } from './types';

type Act = (fn: () => Promise<unknown>) => Promise<void>;

const LABEL: Record<HandCondition, string> = { poisoned: 'Poisoned', drunk: 'Made drunk' };

const send = (view: StView, act: Act, override: Override) => act(() => api(`/api/games/${view.game.id}/st/override`, {
  method: 'POST', body: { ...override, phase: view.game.currentPhase },
}));

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-t border-gold/20 pt-3 first:border-0 first:pt-0">
      <p className="mb-2 font-display text-xs uppercase tracking-[0.2em] text-gold">{title}</p>
      {children}
    </div>
  );
}

/** The Storyteller's own corrections for one player, inside that player's grimoire card. Each one is logged as an override. */
export function OverrideBox({ seat, view, act }: { seat: StSeat; view: StView; act: Act }) {
  const confirm = useConfirm();
  const [working, setWorking] = useState(false);
  const save = async (override: Override, question?: string) => {
    if (working || (question && !(await confirm(question)))) return;
    setWorking(true);
    try { await send(view, act, override); } finally { setWorking(false); }
  };
  const name = seat.displayName;
  const dead = !seat.isAlive || seat.looksDead;
  const conditions = (view.day?.conditions ?? view.night?.conditions ?? {})[seat.id] ?? [];
  const herringFor = view.characters.find(c => moduleOrNull(c.id)?.needsRedHerring);
  const isHerring = view.setup?.redHerringSeatId === seat.id;

  return (
    <section aria-label={`Override ${name}`} className="mt-3 grid gap-3 rounded-lg border border-ember/50 bg-ink/40 p-3">
      <p className="text-sm text-mist">This changes only what you pick. No ability follows from it.</p>
      <Part title="Dead or alive">
        <Button variant="ghost" block={false} disabled={working}
          onClick={() => save({ kind: 'life', seatId: seat.id, alive: dead }, dead
            ? `Bring ${name} back to life? Every phone shows it right away.`
            : `Override ${name} to dead? Every phone shows it right away, even at night.`)}>
          {dead ? 'Bring back to life' : 'Set to dead'}
        </Button>
      </Part>
      {!seat.travellerRole && (
        <RoleOverride key={`${seat.currentCharacterId}:${seat.alignment}:${seat.drunkShownCharacterId}`} seat={seat} view={view} save={save} working={working} />
      )}
      <Part title="Attached states">
        <div className="grid gap-3">
          {HAND_CONDITIONS.map(condition => {
            const on = conditions.some(c => c.kind === condition);
            return (
              <label key={condition} className="flex min-h-11 items-center gap-3">
                <input type="checkbox" className="size-5 accent-gold" checked={on} disabled={working}
                  onChange={() => save({ kind: 'condition', seatId: seat.id, condition, on: !on })} />
                {LABEL[condition]}
              </label>
            );
          })}
          <p className="text-sm text-mist">Stays until you take it off. {name} is never told.</p>
          {dead && (
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" className="size-5 accent-gold" checked={seat.ghostVoteUsed} disabled={working}
                onChange={() => save({ kind: 'ghost_vote', seatId: seat.id, used: !seat.ghostVoteUsed })} />
              Ghost vote used
            </label>
          )}
          {herringFor && (isHerring ? <p className="text-sm">{name} is the {herringFor.name}’s red herring. To move it, open another player.</p> : (
            <Button variant="ghost" block={false} disabled={working}
              onClick={() => save({ kind: 'red_herring', seatId: seat.id }, `Make ${name} the red herring?`)}>
              Make them the red herring
            </Button>
          ))}
          <TwinOverride seat={seat} view={view} save={save} working={working} />
        </div>
      </Part>
    </section>
  );
}

type Save = (override: Override, question?: string) => Promise<void>;

function RoleOverride({ seat, view, save, working }: { seat: StSeat; view: StView; save: Save; working: boolean }) {
  const [characterId, setCharacterId] = useState(seat.currentCharacterId ?? '');
  const [alignment, setAlignment] = useState(seat.alignment ?? 'good');
  const [shownId, setShownId] = useState(seat.drunkShownCharacterId ?? '');
  const character = view.characters.find(c => c.id === characterId);
  const shownTeam = shownTeamOf(characterId);
  const same = characterId === seat.currentCharacterId && alignment === seat.alignment && (!shownTeam || shownId === seat.drunkShownCharacterId);
  return (
    <Part title="Role and team">
      <div className="grid gap-2">
        <label className="text-sm">Role
          <Select aria-label="Role" value={characterId} onChange={event => {
            const next = view.characters.find(c => c.id === event.target.value);
            setCharacterId(event.target.value);
            if (next) setAlignment(next.defaultAlignment);
            setShownId('');
          }}>
            {view.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </label>
        {shownTeam && (
          <label className="text-sm">Role they think they are
            <Select aria-label="Role they think they are" value={shownId} onChange={event => setShownId(event.target.value)}>
              <option value="">Choose a role</option>
              {view.characters.filter(c => c.team === shownTeam).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </label>
        )}
        <label className="text-sm">Team
          <Select aria-label="Team" value={alignment} onChange={event => setAlignment(event.target.value === 'evil' ? 'evil' : 'good')}>
            <option value="good">Good</option>
            <option value="evil">Evil</option>
          </Select>
        </label>
        <Button variant="ghost" block={false} disabled={working || same || !character || Boolean(shownTeam && !shownId)}
          onClick={() => save(
            { kind: 'role', seatId: seat.id, characterId, alignment, ...(shownTeam ? { shownCharacterId: shownId } : {}) },
            `Make ${seat.displayName} the ${character?.name} (${alignment})? Only their phone is told.`)}>
          Save role
        </Button>
      </div>
    </Part>
  );
}

function TwinOverride({ seat, view, save, working }: { seat: StSeat; view: StView; save: Save; working: boolean }) {
  const holds = (s: StSeat) => !!s.currentCharacterId && !!moduleOrNull(s.currentCharacterId)?.hasTwin;
  const pairs = view.characters.some(c => moduleOrNull(c.id)?.hasTwin);
  const twinOf = (s: StSeat) => s.goodTwin?.current ? s.goodTwin.withSeatId
    : view.seats.find(o => o.goodTwin?.current && o.goodTwin.withSeatId === s.id)?.id ?? '';
  const now = twinOf(seat);
  const [picked, setPicked] = useState<string | null>(null);
  if (!pairs || seat.travellerRole) return null;
  const maker = view.characters.find(c => moduleOrNull(c.id)?.hasTwin)!.name;
  const others = view.seats.filter(s => s.id !== seat.id && !s.travellerRole && s.alignment !== seat.alignment && (holds(seat) || holds(s)));
  if (!holds(seat) && !others.length && !now) {
    return <p className="text-sm text-mist">To pair {seat.displayName} as a twin, one of the two must be the {maker}, on the other team.</p>;
  }
  const value = picked ?? now;
  const nameOf = (id: string) => view.seats.find(s => s.id === id)?.displayName ?? '?';
  const holder = holds(seat) ? seat : view.seats.find(s => s.id === (value || now) && holds(s));
  return (
    <div className="grid gap-2">
      <label className="text-sm">Twin
        <Select aria-label="Twin" value={value} onChange={event => setPicked(event.target.value)}>
          <option value="">No twin</option>
          {now && !others.some(s => s.id === now) && <option value={now}>{nameOf(now)}</option>}
          {others.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
        </Select>
      </label>
      <Button variant="ghost" block={false} disabled={working || value === now || !holder}
        onClick={async () => {
          await save({ kind: 'twin', seatId: holder!.id, otherSeatId: !value ? null : holder!.id === seat.id ? value : seat.id },
            value ? `Pair ${seat.displayName} and ${nameOf(value)} as twins? Both phones are told.` : `End ${seat.displayName}’s twin pair? Both phones are told.`);
          setPicked(null);
        }}>
        Save twin
      </Button>
    </div>
  );
}

/** Before the start only this can be overridden: characters are still being picked in the setup next to it. */
export function SetupLifePanel({ view, act }: { view: StView; act: Act }) {
  const confirm = useConfirm();
  if (!view.seats.length) return null;
  return (
    <Card>
      <details>
        <summary className="min-h-11 cursor-pointer content-center font-display text-lg">Override: dead or alive</summary>
        <p className="mb-3 text-sm text-mist">Someone set to dead starts night 1 dead.</p>
        <ul className="grid gap-2">
          {view.seats.map(s => (
            <li key={s.id} className="flex items-center justify-between gap-2">
              <span className={`min-w-0 truncate ${s.isAlive ? '' : 'text-mist line-through'}`}>{s.displayName}</span>
              <Button variant="ghost" block={false} aria-label={s.isAlive ? `Set ${s.displayName} to dead` : `Bring ${s.displayName} back to life`}
                onClick={async () => {
                  if (await confirm(s.isAlive ? `Set ${s.displayName} to dead? Every phone shows it right away.` : `Bring ${s.displayName} back to life?`)) {
                    await send(view, act, { kind: 'life', seatId: s.id, alive: !s.isAlive });
                  }
                }}>
                {s.isAlive ? 'Set to dead' : 'Bring back'}
              </Button>
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}
