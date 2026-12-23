'use client';

import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { teamStyle } from '@/components/ui';
import { storage } from '@/lib/client/api';
import { poolNeeds, tickedByKind } from '@/lib/rules/pool';
import type { StCharacter } from './types';

/** The characters the Storyteller left out of the draw are kept on this device. */
const OFF_KEY = 'cc_draw_pool_off';
const KINDS = ['townsfolk', 'outsider', 'minion', 'demon'] as const;
const PLURAL: Record<(typeof KINDS)[number], string> = { townsfolk: 'Townsfolk', outsider: 'Outsiders', minion: 'Minions', demon: 'Demons' };
const noopSubscribe = () => () => {};
// The stored text itself, so the same answer comes back until it changes.
const readStored = (key: string) => {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};
const parseOff = (raw: string): string[] => {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

export interface DrawPoolState {
  /** The characters that may be drawn. */
  ticked: string[];
  /** How many characters the script has to draw from. */
  total: number;
  /** False while the whole script is ticked. */
  narrowed: boolean;
  setTicked: (ids: string[]) => void;
}

/** The pool for "Draw from the bag": the whole script until the Storyteller unticks something. */
export function useDrawPool(characters: StCharacter[], customGameId?: string): DrawPoolState {
  const key = customGameId ? `${OFF_KEY}_${customGameId}` : OFF_KEY;
  const readPool = useCallback(() => readStored(key), [key]);
  const stored = useSyncExternalStore(noopSubscribe, readPool, () => '');
  const [picked, setPicked] = useState<string[] | null>(null);
  return useMemo(() => {
    const drawable = characters.filter(c => (KINDS as readonly string[]).includes(c.team)).map(c => c.id);
    const off = new Set(picked ?? parseOff(stored));
    const ticked = drawable.filter(id => !off.has(id));
    return {
      ticked,
      total: drawable.length,
      narrowed: ticked.length < drawable.length,
      setTicked: ids => {
        const keep = new Set(ids);
        const next = drawable.filter(id => !keep.has(id));
        setPicked(next);
        storage.set(key, next);
      },
    };
  }, [characters, picked, stored, key]);
}

/** The checklist: every character of the script by kind, with how many of each the game needs. */
export function DrawPool({ characters, playerCount, pool }: { characters: StCharacter[]; playerCount: number; pool: DrawPoolState }) {
  const ticked = new Set(pool.ticked);
  const have = tickedByKind(characters, pool.ticked);
  const need = poolNeeds(characters, playerCount, pool.ticked);
  const small = 'min-h-11 rounded-full border border-gold/25 px-3 text-sm text-mist hover:border-gold/60 hover:text-parchment';
  return (
    <div className="mt-3 rounded-lg border border-gold/25 bg-ink/40 p-3">
      <p className="text-sm text-mist">Tick the characters this game may use. The draw picks from them at random.</p>
      {KINDS.map(kind => {
        const group = characters.filter(c => c.team === kind);
        if (group.length === 0) return null;
        const ids = group.map(c => c.id);
        const short = have[kind].length < need[kind];
        return (
          <div key={kind} role="group" aria-label={PLURAL[kind]} className="mt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                <span className={`font-display ${teamStyle[kind]}`}>{PLURAL[kind]}</span>
                <span className={`ml-2 text-sm ${short ? 'text-ember' : 'text-mist'}`}>
                  {need[kind] === 0 ? 'none needed' : `at least ${need[kind]}`} · {have[kind].length} ticked
                </span>
              </p>
              {group.length > 1 && (
                <span className="flex gap-2">
                  <button type="button" className={small} aria-label={`Tick all ${PLURAL[kind]}`}
                    onClick={() => pool.setTicked([...pool.ticked, ...ids])}>All</button>
                  <button type="button" className={small} aria-label={`Untick all ${PLURAL[kind]}`}
                    onClick={() => pool.setTicked(pool.ticked.filter(id => !ids.includes(id)))}>None</button>
                </span>
              )}
            </div>
            <ul className="mt-1 grid grid-cols-2 gap-x-2 sm:grid-cols-3">
              {group.map(c => (
                <li key={c.id}>
                  <label className="flex min-h-11 items-center gap-2">
                    <input type="checkbox" className="h-5 w-5 shrink-0 accent-gold" checked={ticked.has(c.id)}
                      onChange={e => pool.setTicked(e.target.checked ? [...pool.ticked, c.id] : pool.ticked.filter(id => id !== c.id))} />
                    <span className="min-w-0 text-[0.95rem] leading-tight">{c.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
