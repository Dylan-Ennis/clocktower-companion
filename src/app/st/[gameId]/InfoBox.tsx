'use client';

import { useEffect, useState } from 'react';
import { Button, Select } from '@/components/ui';
import { createSaveQueue } from '@/lib/client/saveQueue';
import { checkInfo, renderInfo, type InfoContext, type InfoDraft } from '@/lib/rules/info';
import type { NightRowCharacter, StView } from './types';

type Act = (fn: () => Promise<unknown>) => Promise<void>;
type Post = (path: string, body?: unknown) => Promise<unknown>;

const PAIR_TEAM: Record<string, string> = { washerwoman: 'townsfolk', librarian: 'outsider', investigator: 'minion' };
const MAX: Record<string, number> = { chef: 15, empath: 2, chambermaid: 2 };
/** Info about one player's character where the Storyteller also chooses the player. */
const PICKS_PLAYER = ['grandmother'];

/** Enough of the grimoire to preview the sentence the player will read. */
export function previewContext(view: StView, receiverSeatId: string, picks: string[]): InfoContext {
  return {
    seats: view.seats.map(s => ({
      seatId: s.id, seatNumber: s.seatNumber, name: s.displayName, characterId: s.currentCharacterId ?? 'chef',
      aliveNow: s.isAlive, drunkShownCharacterId: s.drunkShownCharacterId, alignment: s.alignment ?? undefined,
    })),
    receiverSeatId, redHerringSeatId: null, picks, executedSeatId: null, poisonedSeatIds: [], bluffs: [],
    night: 1, seed: '', wokeTonightSeatIds: [], effects: [],
  };
}

const TRUTH: Record<string, string> = { true: 'true', false: 'false', n_a: '' };

/** Whether a change is still on its way: not once the server has refused that very answer. */
export function isSaving(s: { touched: boolean; wanted: string; saved: string | null; refused: string | null }): boolean {
  return s.touched && s.wanted !== s.saved && s.wanted !== s.refused;
}

/** The info row: the true answer is filled in and goes out at dawn; the ST's changes save themselves. */
export function InfoBox({ row, view, act, post }: { row: NightRowCharacter; view: StView; act: Act; post: Post }) {
  const info = row.info!;
  // Told already, with their role card (the Lunatic's fake Demon info): there is nothing to change.
  if (info.sent?.released) {
    return (
      <div className="mt-3 rounded-lg border border-azure/40 bg-azure/10 p-3">
        <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">Their info</p>
        <p className="mt-2 italic text-parchment">&ldquo;{info.sent.text}&rdquo;</p>
        <p className="mt-2 text-sm text-mist">Shown to them</p>
      </div>
    );
  }
  const start = info.sent?.draft ?? info.suggestion;
  if (!start) {
    return (
      <p className="mt-2 text-mist">
        {row.realPrompt ? 'Their info appears here once they choose.' : 'Nothing to tell them yet.'}
      </p>
    );
  }
  // Not keyed on the saved answer: a save landing (or a late poll) never wipes the ST's newer edits.
  return <InfoForm row={row} start={start} view={view} act={act} post={post} />;
}

function InfoForm({ row, start, view, act, post }: { row: NightRowCharacter; start: InfoDraft; view: StView; act: Act; post: Post }) {
  const info = row.info!;
  const [edited, setEdited] = useState<InfoDraft | null>(null);
  const [touched, setTouched] = useState(false);
  const setDraft = (d: InfoDraft) => { setEdited(d); setTouched(true); };
  const draft = edited ?? start;
  // Ticked for one exact answer: editing the answer clears it.
  const [countedFor, setCounted] = useState<string | null>(info.sent?.counted ? JSON.stringify(info.sent.draft) : null);
  const setCountedFor = (v: string | null) => { setCounted(v); setTouched(true); };
  // The saved answer was deleted (the player chose again): start over from the new suggestion.
  const hasSent = !!info.sent;
  const [hadSent, setHadSent] = useState(hasSent);
  if (hasSent !== hadSent) {
    setHadSent(hasSent);
    if (!hasSent) { setEdited(null); setTouched(false); setCounted(null); }
  }
  const kind = info.kind;
  const notMe = view.seats.filter(s => s.id !== row.seatId);
  const others: [string, string] = [notMe[0]?.id ?? '', notMe[1]?.id ?? ''];
  const ctx = previewContext(view, row.seatId, row.submission?.targetSeatIds ?? []);
  const preview = renderInfo(kind, draft, ctx);
  // The Undertaker's executed player isn't in this view, so the server's flag covers them.
  const registrationPossible = checkInfo(kind, draft, ctx).involvesRegistration || (kind === 'undertaker' && info.registrationPossible);
  const countsAsTrue = registrationPossible && countedFor === JSON.stringify(draft);
  // Nothing to press: each change saves itself at once (Dawn waits for it). Untouched, the suggestion goes out at dawn.
  const wanted = JSON.stringify({ draft, countsAsTrue });
  const saved = info.sent ? JSON.stringify({ draft: info.sent.draft, countsAsTrue: info.sent.counted }) : null;
  const [refused, setRefused] = useState<string | null>(null);
  const saving = isSaving({ touched, wanted, saved, refused });
  const [queue] = useState(() => createSaveQueue(body => act(async () => {
    try {
      setRefused(null);
      await post('info', { seatId: row.seatId, ...JSON.parse(body) });
    } catch (err) {
      setRefused(body);
      throw err;
    }
  })));
  useEffect(() => { if (!hasSent) queue.forget(); }, [hasSent, queue]);
  useEffect(() => { if (touched) queue.want(wanted); }, [touched, wanted, queue]);
  const seatOptions = view.seats.map(s => <option key={s.id} value={s.id}>{s.seatNumber}. {s.displayName}</option>);

  return (
    <div className="mt-3 rounded-lg border border-azure/40 bg-azure/10 p-3">
      <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">Their info</p>
      {info.note && <p className="mt-1 text-sm text-ember">{info.note}</p>}

      {draft.type === 'two_players_one_character' && (
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {[0, 1].map(i => (
            <Select key={i} aria-label={`Player ${i + 1}`} value={draft.playerSeatIds[i]}
              onChange={e => {
                const ids = [...draft.playerSeatIds] as [string, string];
                ids[i] = e.target.value;
                setDraft({ ...draft, playerSeatIds: ids });
              }}>
              {seatOptions}
            </Select>
          ))}
          <Select aria-label="Character" value={draft.characterId} onChange={e => setDraft({ ...draft, characterId: e.target.value })}>
            {view.characters.filter(c => c.team === PAIR_TEAM[kind]).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </div>
      )}

      {kind === 'librarian' && (
        <label className="mt-2 flex min-h-12 items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-gold" checked={draft.type === 'number'}
            onChange={e => setDraft(e.target.checked ? { type: 'number', number: 0 }
              : { type: 'two_players_one_character', playerSeatIds: others, characterId: view.characters.find(c => c.team === 'outsider')!.id })} />
          No Outsiders in play
        </label>
      )}

      {draft.type === 'number' && kind in MAX && (
        <div className="mt-2 flex items-center gap-3">
          <Button variant="ghost" block={false} className="font-body" aria-label="Less" disabled={draft.number <= 0}
            onClick={() => setDraft({ type: 'number', number: draft.number - 1 })}>−</Button>
          <span className="w-10 text-center font-display text-3xl text-gold">{draft.number}</span>
          <Button variant="ghost" block={false} className="font-body" aria-label="More" disabled={draft.number >= MAX[kind]}
            onClick={() => setDraft({ type: 'number', number: draft.number + 1 })}>+</Button>
        </div>
      )}

      {draft.type === 'number' && kind === 'fortuneteller' && (
        <div className="mt-2 flex gap-2">
          {[1, 0].map(n => (
            <Button key={n} variant={draft.number === n ? 'primary' : 'ghost'} block={false} onClick={() => setDraft({ type: 'number', number: n })}>
              {n === 1 ? 'Yes' : 'No'}
            </Button>
          ))}
        </div>
      )}

      {draft.type === 'character' && (
        <div className={`mt-2 grid gap-2 ${PICKS_PLAYER.includes(kind) ? 'sm:grid-cols-2' : 'max-w-xs'}`}>
          {PICKS_PLAYER.includes(kind) && (
            // Choosing another player shows their own character: the Storyteller may still change it.
            <Select aria-label="Player" value={draft.playerSeatId ?? ''}
              onChange={e => setDraft({ ...draft, playerSeatId: e.target.value, characterId: view.seats.find(s => s.id === e.target.value)?.currentCharacterId ?? draft.characterId })}>
              {notMe.map(s => <option key={s.id} value={s.id}>{s.seatNumber}. {s.displayName}</option>)}
            </Select>
          )}
          <Select aria-label="Character" value={draft.characterId} onChange={e => setDraft({ ...draft, characterId: e.target.value })}>
            {view.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </div>
      )}

      {draft.type === 'characters' && (
        <Checks label="Characters" selected={draft.characterIds} onChange={characterIds => setDraft({ ...draft, characterIds })}
          options={view.characters.map(c => ({ id: c.id, label: c.name }))} />
      )}

      {draft.type === 'players' && (
        <Checks label="Players" selected={draft.playerSeatIds} onChange={playerSeatIds => setDraft({ ...draft, playerSeatIds })}
          options={view.seats.map(s => ({ id: s.id, label: `${s.seatNumber}. ${s.displayName}` }))} />
      )}

      {draft.type === 'demon_info' && draft.minionSeatIds && draft.bluffIds && (
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {draft.minionSeatIds.map((id, i) => (
            // Not themself, and nobody already shown in another box.
            <Select key={`m${i}`} aria-label={`Shown as Minion ${i + 1}`} value={id}
              onChange={e => setDraft({ ...draft, minionSeatIds: draft.minionSeatIds!.map((x, j) => (j === i ? e.target.value : x)) })}>
              {view.seats.filter(s => s.id !== row.seatId && (s.id === id || !draft.minionSeatIds!.includes(s.id)))
                .map(s => <option key={s.id} value={s.id}>{s.seatNumber}. {s.displayName}</option>)}
            </Select>
          ))}
          {draft.bluffIds.map((id, i) => (
            <Select key={`b${i}`} aria-label={`Bluff ${i + 1}`} value={id}
              onChange={e => setDraft({ ...draft, bluffIds: draft.bluffIds!.map((x, j) => (j === i ? e.target.value : x)) })}>
              {view.characters.filter(c => c.defaultAlignment === 'good' && (c.id === id || !draft.bluffIds!.includes(c.id)))
                .map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          ))}
        </div>
      )}

      {draft.type === 'grimoire'
        ? <p className="mt-2 text-parchment">The whole grimoire, as it stands at dawn.</p>
        : <p className="mt-2 italic text-parchment">&ldquo;{preview}&rdquo;</p>}

      {registrationPossible && (
        <label className="mt-2 flex min-h-12 items-center gap-2 text-sm text-mist">
          <input type="checkbox" className="h-5 w-5 accent-gold" checked={countsAsTrue}
            onChange={e => setCountedFor(e.target.checked ? JSON.stringify(draft) : null)} />
          Counts as true (a Spy or Recluse registering)
        </label>
      )}

      <p className="mt-2 text-sm text-mist">
        {saving ? 'Saving…'
          : refused === wanted ? 'Not saved: the app refused this answer'
          : info.sent?.released ? `Shown to them${TRUTH[info.sent.truth] ? ` · ${TRUTH[info.sent.truth]}` : ''}`
            : info.sent ? `Saved · goes to them at dawn${TRUTH[info.sent.truth] ? ` · ${TRUTH[info.sent.truth]}` : ''}`
              : 'Goes to them at dawn as shown'}
      </p>
    </div>
  );
}

/** Pick any number of items: a wrapping row of tick boxes, large enough to tap. */
export function Checks({ label, options, selected, onChange }: {
  label: string; options: { id: string; label: string }[]; selected: string[]; onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset className="mt-2">
      <legend className="sr-only">{label}</legend>
      <div className="flex flex-wrap gap-x-4">
        {options.map(o => (
          <label key={o.id} className="flex min-h-12 items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-gold" checked={selected.includes(o.id)}
              onChange={e => onChange(e.target.checked ? [...selected, o.id] : selected.filter(x => x !== o.id))} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
