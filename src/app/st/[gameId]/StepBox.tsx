'use client';

import { useState } from 'react';
import { Button, Select } from '@/components/ui';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import type { EffectKind, NightRowCharacter, StepChoice, StepResult } from './types';
import { listed, withNames } from './words';

type Act = (fn: () => Promise<unknown>) => Promise<void>;
type Post = (path: string, body?: unknown) => Promise<unknown>;

const EFFECT: Record<EffectKind, string> = {
  poisoned: 'is poisoned',
  drunk: 'is drunk',
  protected: 'is protected',
  safe: 'cannot die',
  master: 'is the master',
  red_herring: 'is the red herring',
  appears_dead: 'appears dead',
  grandchild: 'is the grandchild',
  used: 'has used their ability',
  exorcised: 'is exorcised',
  sober: 'is sober and healthy',
};

/** How long an effect lasts, seen from the night it starts in: ' tonight', ' until dusk', or nothing when it has no set end. */
function until(endsPhase: string | null, night: string): string {
  if (endsPhase === null) return '';
  if (endsPhase === night) return ' tonight';
  if (endsPhase === `D${night.slice(1)}`) return ' until dusk';
  return ` until the end of ${endsPhase.startsWith('N') ? 'night' : 'day'} ${endsPhase.slice(1)}`;
}

interface Names { nameOf: (seatId: string | null) => string; charName: (characterId: string) => string; isGood: (seatId: string) => boolean; night: string }

type Survivors = NonNullable<NightRowCharacter['step']>['survivors'];

/** What someone learns at dawn from another player's step. */
function learns(draft: StepResult['infoFor'][number]['draft'], { nameOf, charName, isGood }: Omit<Names, 'night'>): string {
  switch (draft.type) {
    case 'players': {
      const who = draft.playerSeatIds.length ? listed(draft.playerSeatIds.map(nameOf)) : 'nobody';
      if (draft.characterId && moduleOrNull(draft.characterId)?.hasTwin) {
        return isGood(draft.playerSeatIds[0]) ? `learns at dawn that ${who} is the ${charName(draft.characterId)} but is good, and that they are the evil one of the pair`
          : `learns at dawn that ${who} is the ${charName(draft.characterId)}, and that they are the good twin`;
      }
      if (!draft.characterId) return `learns these names at dawn: ${who}`;
      return `learns at dawn that ${who} ${draft.playerSeatIds.length === 1 ? 'is' : 'are'} the ${charName(draft.characterId)}`;
    }
    case 'character':
      return `learns at dawn that ${draft.playerSeatId ? nameOf(draft.playerSeatId) : 'the player they chose'} is the ${charName(draft.characterId)}`;
    case 'characters': return `learns these characters at dawn: ${draft.characterIds.length ? listed(draft.characterIds.map(charName)) : 'none'}`;
    case 'number': return `learns the number ${draft.number} at dawn`;
    default: return 'learns something at dawn';
  }
}

/** A step's result as plain sentences: "Ann is drunk until dusk." `survivors`: those it leaves alive, if known. `worked`: whether their ability works at this point of the night. */
function sentences(r: StepResult, actor: string, { nameOf, charName, isGood, night }: Names, survivors: Survivors = [], worked = true): string[] {
  const saved = survivors.flatMap(s => (s.savedBy ? [`${nameOf(s.seatId)} survives: the ${charName(s.savedBy)}’s ability stops the kill.`] : []));
  const spared = survivors.filter(s => !s.savedBy).map(s => nameOf(s.seatId));
  // A death that only seems to happen comes with this effect on the same player.
  const seems = (seatId: string) => r.effects.some(e => e.effect === 'appears_dead' && e.seatId === seatId);
  // The Demon dies in place of the player it passes itself on to (the Fang Gu).
  const jumps = r.deaths.some(d => d.cause === 'starpass_self_kill');
  const said = [
    ...(r.blockedBy && !saved.length ? [`The ${charName(r.blockedBy)}’s ability stops ${r.deaths.length ? 'a' : 'the'} kill.`] : saved),
    ...r.deaths.map(d => (seems(d.seatId) ? `${nameOf(d.seatId)} seems to die, but is still alive. Announce it as a death.` : `${nameOf(d.seatId)} dies.`)),
    ...(spared.length ? [`The ${actor} died, or is now drunk or poisoned, before the rest: ${listed(spared)} ${spared.length === 1 ? 'survives' : 'survive'}.`] : []),
    ...r.revivals.map(id => `${nameOf(id)} comes back to life.`),
    ...r.roleChanges.map(c => (c.alignmentOnly ? `${nameOf(c.seatId)}, the ${charName(c.toCharacterId)}, is now ${c.toAlignment}. They learn it at dawn.`
      : `${nameOf(c.seatId)} becomes the ${charName(c.toCharacterId)}${jumps ? `, on the ${c.toAlignment} team. They learn it at dawn` : ''}.`)),
    ...r.effects.filter(e => e.effect !== 'appears_dead' && !(jumps && e.effect === 'used')).map(e => `${nameOf(e.seatId)} ${EFFECT[e.effect]}${until(e.endsPhase, night)}.`),
    ...r.infoFor.map(i => `${nameOf(i.seatId)} ${learns(i.draft, { nameOf, charName, isGood })}.`),
  ];
  // A poisoned or drunk player may still use up an ability, so there can be more to say.
  if (r.outcome === 'poisoned_no_effect' || (r.outcome === 'recorded' && !worked && !said.length)) said.unshift(`The ${actor} is poisoned or drunk: ${said.length ? 'the ability fails' : 'nothing happens'}.`);
  if (r.outcome === 'exorcised') said.unshift(`The ${actor} was exorcised: tonight’s choice does nothing.`);
  return said.length ? said : ['Nothing happens.'];
}

/** The result, then what else this character's turn means ("If nobody is executed tomorrow, evil wins."). */
function withNotes(lines: string[], row: NightRowCharacter, { nameOf }: Names): string[] {
  const notes = (row.happens ?? []).map(l => withNames(l, nameOf));
  return [...lines.filter(l => !notes.length || l !== 'Nothing happens.'), ...notes];
}

/** The same box for a turn with nothing to confirm: what it does, in words. */
export function HappensBox({ row, nameOf }: { row: NightRowCharacter; nameOf: Names['nameOf'] }) {
  return (
    <div className="mt-3 rounded-lg border border-azure/40 bg-azure/10 p-3">
      <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">What happens</p>
      <Lines lines={row.happens!.map(l => withNames(l, nameOf))} />
    </div>
  );
}

/** What the Storyteller picked for each choice. */
interface Picks {
  drunk?: string;
  /** Who dies. 'nobody' is a pick too: until there is one, the step can't be confirmed. */
  victim?: string;
  revived?: string[];
  /** The good twin. */
  twin?: string;
}
const NOBODY = 'nobody';

/** The suggestion with the Storyteller's picks in it. The server checks it against its own suggestion. */
function withPicks(prefill: StepResult, choices: StepChoice[], picks: Picks): StepResult {
  /** Moves the first item on one of these seats to the picked seat. */
  const move = <T extends { seatId: string }>(items: T[], seatIds: string[], to: string | undefined, fits: (item: T) => boolean = () => true): T[] => {
    const at = items.findIndex(i => fits(i) && seatIds.includes(i.seatId));
    return to === undefined ? items : items.map((item, i) => (i === at ? { ...item, seatId: to } : item));
  };
  return choices.reduce((r, c) => {
    if (c.kind === 'pick_drunk') return { ...r, effects: move(r.effects, c.seatIds, picks.drunk, e => e.effect === 'drunk') };
    if (c.kind === 'pick_victim') {
      const v = c.victims.find(x => x.death.seatId === picks.victim);
      return v ? {
        ...r, deaths: [...r.deaths, { seatId: v.death.seatId, cause: v.death.cause }],
        effects: [...r.effects, ...v.effects.map(({ seatId, effect, endsPhase }) => ({ seatId, effect, endsPhase: endsPhase ?? null }))],
      } : r;
    }
    if (c.kind === 'pick_twin') return { ...r, infoFor: [...r.infoFor, ...(c.twins.find(t => t.seatId === picks.twin)?.infoFor ?? [])] };
    if (c.kind === 'may_revive' && picks.revived) return { ...r, revivals: [...r.revivals.filter(id => !c.seatIds.includes(id)), ...picks.revived] };
    return r;
  }, prefill);
}

/** A character's night step: the suggestion in words, the choices the Storyteller has, then Confirm. */
export function StepBox({ row, actor, names, act, post }: { row: NightRowCharacter; actor: string; names: Names; act: Act; post: Post }) {
  const step = row.step!;
  if (step.automatic && !step.confirmed) {
    return <p className="mt-2 text-mist">Waiting for earlier night choices and rulings.</p>;
  }
  if (step.confirmed && !step.outOfDate) {
    const revived = step.confirmed.revivals[0];
    const survivors = step.revivalPreviews?.[revived]?.survivors ?? step.survivors;
    return (
      <div className="mt-3 rounded-lg border border-gold/30 bg-ink/50 p-3">
        <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">{step.automatic ? 'Resolved automatically' : 'Confirmed'}</p>
        {row.gainedAbility
          ? <p className="mt-1">{names.nameOf(row.seatId)} gains the {names.charName(row.gainedAbility)} ability.</p>
          : <Lines lines={withNotes(sentences(step.confirmed, actor, names, survivors, row.worked), row, names)} />}
        {row.gainedAbility && <Lines lines={withNotes([], row, names)} />}
        {!step.automatic && !step.locked && <ChangeButton row={row} act={act} post={post} />}
      </div>
    );
  }
  // A new suggestion starts the form over, so old picks never carry into it.
  return <StepForm key={JSON.stringify([step.prefill, step.choices, step.revivalPreviews])} row={row} actor={actor} names={names} act={act} post={post} />;
}

/** Takes the confirmed result back. */
function ChangeButton({ row, act, post }: { row: NightRowCharacter; act: Act; post: Post }) {
  return (
    <button className="min-h-12 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline"
      onClick={() => act(() => post('step-undo', { seatId: row.seatId, repeat: row.repeat, afterSwap: row.afterSwap }))}>
      Change
    </button>
  );
}

function StepForm({ row, actor, names, act, post }: { row: NightRowCharacter; actor: string; names: Names; act: Act; post: Post }) {
  const { prefill, choices, confirmed, outOfDate, survivors, revivalPreviews } = row.step!;
  const [picks, setPicks] = useState<Picks>({});
  const revived = picks.revived?.[0];
  const preview = revived === undefined ? undefined : revivalPreviews?.[revived];
  const result = withPicks(preview?.result ?? prefill, choices, picks);
  // The Evil Twin's own side: a good player can become them.
  const goodHolder = names.isGood(row.seatId);
  const noTwin = choices.some(c => c.kind === 'pick_twin') && picks.twin === undefined;
  const toPick = noTwin || (choices.some(c => c.kind === 'pick_victim') && picks.victim === undefined);
  const pick = (p: Picks) => setPicks({ ...picks, ...p });
  return (
    <div className={`mt-3 rounded-lg border p-3 ${outOfDate ? 'border-ember/60 bg-ember/10' : 'border-azure/40 bg-azure/10'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">What happens</p>
        {outOfDate && <span className="rounded-full border border-ember/60 bg-ember/30 px-3 py-0.5 text-sm">Out of date: check again</span>}
      </div>
      {outOfDate && confirmed && (
        <p className="mt-1 text-sm text-mist">Something has changed since. You confirmed: {sentences(confirmed, actor, names).join(' ')}</p>
      )}
      <Lines lines={noTwin ? [`${goodHolder ? 'This player is good, so pick an evil player as their twin' : 'Pick the good twin'}. Both twins learn at dawn who the other is, and their character.`] : toPick ? [`The ${actor}’s ability kills someone tonight: you say who.`] : withNotes(sentences(result, actor, names, preview?.survivors ?? survivors, row.worked), row, names)} />
      {choices.map(c => <Choice key={c.kind} choice={c} result={result} victim={picks.victim} twin={picks.twin} goodHolder={goodHolder} nameOf={names.nameOf} group={`${row.seatId}-${c.kind}`} onPick={pick} />)}
      <div className="mt-3 flex flex-wrap items-center gap-x-4">
        <Button block={false} disabled={toPick} onClick={() => act(() => post('step', { seatId: row.seatId, result, repeat: row.repeat, afterSwap: row.afterSwap }))}>
          {outOfDate ? 'Confirm again' : 'Confirm'}
        </Button>
        {outOfDate && <ChangeButton row={row} act={act} post={post} />}
      </div>
    </div>
  );
}

function Lines({ lines }: { lines: string[] }) {
  return <div className="mt-1">{lines.map(l => <p key={l}>{l}</p>)}</div>;
}

function Choice({ choice, result, victim, twin, goodHolder, nameOf, group, onPick }: {
  choice: StepChoice; result: StepResult; victim: string | undefined; twin: string | undefined; goodHolder: boolean; nameOf: (seatId: string | null) => string; group: string; onPick: (p: Picks) => void;
}) {
  switch (choice.kind) {
    case 'pick_drunk': {
      const drunk = result.effects.find(e => e.effect === 'drunk' && choice.seatIds.includes(e.seatId))?.seatId;
      return (
        <fieldset className="mt-2">
          <legend className="text-sm text-mist">Who is drunk?</legend>
          <div className="flex flex-wrap gap-x-6">
            {choice.seatIds.map(id => (
              <label key={id} className="flex min-h-12 items-center gap-2">
                <input type="radio" name={group} className="h-5 w-5 accent-gold" checked={drunk === id} onChange={() => onPick({ drunk: id })} />
                {nameOf(id)}
              </label>
            ))}
          </div>
        </fieldset>
      );
    }
    case 'may_revive': {
      const revived = choice.seatIds.filter(id => result.revivals.includes(id));
      if (choice.atMost === 1) {
        return (
          <fieldset className="mt-2">
            <legend className="text-sm text-mist">Who comes back to life?</legend>
            <div className="flex flex-wrap gap-x-6">
              {[null, ...choice.seatIds].map(id => (
                <label key={id ?? 'nobody'} className="flex min-h-12 items-center gap-2">
                  <input type="radio" name={group} className="h-5 w-5 accent-gold" checked={(revived[0] ?? null) === id} onChange={() => onPick({ revived: id ? [id] : [] })} />
                  {id ? nameOf(id) : 'Nobody'}
                </label>
              ))}
            </div>
          </fieldset>
        );
      }
      return (
        <fieldset className="mt-2">
          <legend className="text-sm text-mist">Who comes back to life?</legend>
          <div className="flex flex-wrap gap-x-6">
            {choice.seatIds.map(id => (
              <label key={id} className="flex min-h-12 items-center gap-2">
                <input type="checkbox" className="h-5 w-5 accent-gold" checked={revived.includes(id)}
                  onChange={e => onPick({ revived: e.target.checked ? [...revived, id] : revived.filter(r => r !== id) })} />
                {nameOf(id)}
              </label>
            ))}
          </div>
        </fieldset>
      );
    }
    case 'pick_twin':
      return (
        <label className="mt-3 block max-w-xs text-sm text-gold">
          {goodHolder ? 'You pick their evil twin (any evil player)' : 'You pick the good twin (any good player)'}
          <Select value={twin ?? ''} onChange={e => onPick({ twin: e.target.value || undefined })}>
            <option value="">Choose a player…</option>
            {choice.twins.map(t => <option key={t.seatId} value={t.seatId}>{nameOf(t.seatId)}</option>)}
          </Select>
        </label>
      );
    case 'pick_victim':
      return (
        <div className="mt-2 max-w-xs">
          <Select aria-label="Who dies" value={victim ?? ''} onChange={e => onPick({ victim: e.target.value || undefined })}>
            <option value="">Who dies?</option>
            {choice.victims.map(v => <option key={v.death.seatId} value={v.death.seatId}>{nameOf(v.death.seatId)}</option>)}
            <option value={NOBODY}>Nobody dies</option>
          </Select>
          <p className="mt-1 text-sm text-mist">Players an ability keeps alive right now are not listed.</p>
        </div>
      );
    default:
      return null; // the kill box's own choices
  }
}
