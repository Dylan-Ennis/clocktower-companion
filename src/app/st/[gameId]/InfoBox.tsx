'use client';

import { useEffect, useState } from 'react';
import { Button, Select } from '@/components/ui';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { createSaveQueue } from '@/lib/client/saveQueue';
import { checkInfo, renderInfo, validDraft, type InfoContext, type InfoDraft } from '@/lib/rules/info';
import type { NightRowCharacter, StView } from './types';

type Act = (fn: () => Promise<unknown>) => Promise<void>;
type Post = (path: string, body?: unknown) => Promise<unknown>;

/** Enough of the grimoire to preview the sentence the player will read. */
export function previewContext(view: StView, receiverSeatId: string, picks: string[]): InfoContext {
  return {
    seats: view.seats.flatMap(s => s.currentCharacterId ? [{
      seatId: s.id, seatNumber: s.seatNumber, name: s.displayName, characterId: s.currentCharacterId,
      aliveNow: s.isAlive, drunkShownCharacterId: s.drunkShownCharacterId, alignment: s.alignment ?? undefined,
    }] : []),
    receiverSeatId, redHerringSeatId: view.setup?.redHerringSeatId ?? null, picks,
    executedSeatId: null, poisonedSeatIds: view.night?.impairedSeatIds ?? [], bluffs: [],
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
  const notMe = view.seats.filter(s => s.id !== row.seatId && s.currentCharacterId);
  const others: [string, string] = [notMe[0]?.id ?? '', notMe[1]?.id ?? ''];
  const ctx = previewContext(view, row.seatId, row.submission?.targetSeatIds ?? []);
  if (info.suggestion?.type === 'character') ctx.executedSeatId = info.suggestion.playerSeatId ?? null;
  const acceptsNumber = (number: number) => validDraft(kind, { type: 'number', number }, ctx);
  const pairOptions = draft.type === 'two_players_one_character' || draft.type === 'number'
    ? view.characters.filter(c => validDraft(kind, { type: 'two_players_one_character', playerSeatIds: others, characterId: c.id }, ctx))
    : [];
  const firstPairCharacter = pairOptions[0];
  const canChooseNoOutsiders = firstPairCharacter?.team === 'outsider' && acceptsNumber(0);
  const yesOrNo = moduleOrNull(kind)?.needsRedHerring;
  const choosesPlayer = draft.type === 'character' && !validDraft(kind, { type: 'character', characterId: draft.characterId }, ctx);
  const preview = renderInfo(kind, draft, ctx);
  const registrationPossible = checkInfo(kind, draft, ctx).involvesRegistration;
  const registrationNames = view.characters.flatMap(c => {
    const registration = moduleOrNull(c.id)?.registersAs;
    return registration ? [{ name: c.name, asGood: registration.alignment === 'good' }] : [];
  }).sort((a, b) => Number(b.asGood) - Number(a.asGood)).map(c => c.name);
  const registering = registrationNames.length ? `a ${registrationNames.join(' or ')} registering` : 'a character registering differently';
  const countsAsTrue = registrationPossible && countedFor === JSON.stringify(draft);
  // Nothing to press: each change saves itself at once (Dawn waits for it). Untouched, the suggestion goes out at dawn.
  const wanted = JSON.stringify({ draft, countsAsTrue });
  const saved = info.sent ? JSON.stringify({ draft: info.sent.draft, countsAsTrue: info.sent.counted }) : null;
  const [refused, setRefused] = useState<string | null>(null);
  const saving = isSaving({ touched, wanted, saved, refused });
  const [queue] = useState(() => createSaveQueue(body => act(async () => {
    try {
      setRefused(null);
      await post('info', { seatId: row.seatId, repeat: row.repeat, ...JSON.parse(body) });
    } catch (err) {
      setRefused(body);
      throw err;
    }
  })));
  useEffect(() => { if (!hasSent) queue.forget(); }, [hasSent, queue]);
  useEffect(() => { if (touched) queue.want(wanted); }, [touched, wanted, queue]);
  const seatOptions = view.seats.map(s => <option key={s.id} value={s.id}>{s.seatNumber}. {s.displayName}</option>);

  const receiverName = view.characters.find(c => c.id === row.actingAs)?.name ?? 'player';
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
            {pairOptions.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </div>
      )}

      {canChooseNoOutsiders && (
        <label className="mt-2 flex min-h-12 items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-gold" checked={draft.type === 'number'}
            onChange={e => setDraft(e.target.checked ? { type: 'number', number: 0 }
              : { type: 'two_players_one_character', playerSeatIds: others, characterId: firstPairCharacter.id })} />
          No Outsiders in play
        </label>
      )}

      {draft.type === 'number' && !yesOrNo && acceptsNumber(1) && (
        <div className="mt-2 flex items-center gap-3">
          <Button variant="ghost" block={false} className="font-body" aria-label="Less" disabled={!acceptsNumber(draft.number - 1)}
            onClick={() => setDraft({ type: 'number', number: draft.number - 1 })}>−</Button>
          <span className="w-10 text-center font-display text-3xl text-gold">{draft.number}</span>
          <Button variant="ghost" block={false} className="font-body" aria-label="More" disabled={!acceptsNumber(draft.number + 1)}
            onClick={() => setDraft({ type: 'number', number: draft.number + 1 })}>+</Button>
        </div>
      )}

      {draft.type === 'number' && yesOrNo && (
        <div className="mt-2 flex gap-2">
          {[1, 0].map(n => (
            <Button key={n} variant={draft.number === n ? 'primary' : 'ghost'} block={false} onClick={() => setDraft({ type: 'number', number: n })}>
              {n === 1 ? 'Yes' : 'No'}
            </Button>
          ))}
        </div>
      )}

      {draft.type === 'character' && (
        <div className={`mt-2 grid gap-2 ${choosesPlayer ? 'sm:grid-cols-2' : 'max-w-xs'}`}>
          {choosesPlayer && (
            // Choosing another player shows their own character: the Storyteller may still change it.
            <Select aria-label="Player" value={draft.playerSeatId ?? ''}
              onChange={e => setDraft({ ...draft, playerSeatId: e.target.value, characterId: view.seats.find(s => s.id === e.target.value)?.currentCharacterId ?? draft.characterId })}>
              {notMe.filter(s => validDraft(kind, { ...draft, playerSeatId: s.id, characterId: s.currentCharacterId ?? draft.characterId }, ctx))
                .map(s => <option key={s.id} value={s.id}>{s.seatNumber}. {s.displayName}</option>)}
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

      {draft.type === 'grimoire' && !row.worked && view.game.scriptId === 'trouble-brewing' && (
        <PoisonedGrimoire view={view} name={receiverName} draft={draft} onChange={setDraft} />
      )}
      {draft.type === 'grimoire'
        ? <p className="mt-2 text-parchment">{draft.playerSeatIds?.length && !row.worked
          ? `The ${receiverName} sees your substitutions at dawn if still poisoned.` : 'The whole grimoire, as it stands at dawn.'}</p>
        : <p className="mt-2 italic text-parchment">&ldquo;{preview}&rdquo;</p>}

      {registrationPossible && (
        <label className="mt-2 flex min-h-12 items-center gap-2 text-sm text-mist">
          <input type="checkbox" className="h-5 w-5 accent-gold" checked={countsAsTrue}
            onChange={e => setCountedFor(e.target.checked ? JSON.stringify(draft) : null)} />
          Counts as true ({registering})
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
function PoisonedGrimoire({ view, name, draft, onChange }: {
  view: StView; name: string; draft: Extract<InfoDraft, { type: 'grimoire' }>; onChange: (d: InfoDraft) => void;
}) {
  const shown = new Map(draft.playerSeatIds?.map((id, i) => [id, draft.characterIds![i]]));
  const change = (id: string, role: string, actual: string) => {
    if (role === actual) shown.delete(id);
    else shown.set(id, role);
    onChange(shown.size
      ? { type: 'grimoire', playerSeatIds: [...shown.keys()], characterIds: [...shown.values()] }
      : { type: 'grimoire' });
  };
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-gold">Change roles shown to the poisoned {name}</summary>
      {view.seats.map(s => s.currentCharacterId && (
        <label key={s.id} className="mt-2 grid items-center gap-2 sm:grid-cols-2">
          <span>{s.seatNumber}. {s.displayName}</span>
          <Select aria-label={`Show ${s.displayName} as`} value={shown.get(s.id) ?? s.currentCharacterId}
            onChange={e => change(s.id, e.target.value, s.currentCharacterId!)}>
            {view.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </label>
      ))}
      <Button variant="ghost" block={false} onClick={() => onChange({ type: 'grimoire' })}>Show the real grimoire</Button>
    </details>
  );
}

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
