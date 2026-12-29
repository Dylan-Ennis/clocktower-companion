'use client';

import { useState } from 'react';
import { StorytellerThread } from '@/components/chat/StorytellerThread';
import { Button, Card, Select, teamStyle } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { api } from '@/lib/client/api';
import { flushSaves } from '@/lib/client/saveQueue';
import { dawnQuestion } from './dawnQuestion';
import { InfoBox } from './InfoBox';
import { RavenPreset } from './RavenPreset';
import { HappensBox, StepBox } from './StepBox';
import { conditionSentence, listed } from './words';
import type { KillOutcome, KillSuggestion, NightRowCharacter, NightView, StView, Submission } from './types';

type Act = (fn: () => Promise<unknown>) => Promise<void>;

const STEP_LABEL: Record<string, string> = {
  dusk: 'Dusk',
  minion_info: 'Minion info: Minions learn each other and the Demon',
  demon_info: 'Demon info: the Demon learns their Minions and 3 bluffs',
  dawn: 'Dawn',
};

export const phaseName = (phase: string) => `${phase.startsWith('N') ? 'Night' : 'Day'} ${phase.slice(1)}`;

/** What a player chose, in words: "Ann & Bob", "Ann as the Po", "the Po", or "nobody". */
function chosen(s: Submission, nameOf: (id: string | null) => string, charName: (id: string) => string): string {
  const players = s.targetSeatIds.map(nameOf).join(' & ');
  const character = s.characterId ? `the ${charName(s.characterId)}` : '';
  return players && character ? `${players} as ${character}` : players || character || 'nobody';
}

/** The live night: phase controls, who's still choosing, and the checklist in official order. */
export function NightPanel({ view, act }: { view: StView; act: Act }) {
  const confirm = useConfirm();
  const night = view.night as NightView;
  const gameId = view.game.id;
  const nameOf = (seatId: string | null) => view.seats.find(s => s.id === seatId)?.displayName
    ?? view.departedSeats?.find(s => s.id === seatId)?.displayName ?? '—';
  const charName = (id: string) => view.characters.find(c => c.id === id)?.name ?? id;
  const post = (path: string, body?: unknown) => api(`/api/games/${gameId}/st/${path}`, { method: 'POST', body });

  async function dawn() {
    // An info change still on its way lands first, so dawn sends what the ST last chose.
    const unresolved = view.seats.filter(s => s.deathChoice && !s.deathChoice.targetSeatId).map(s => s.displayName);
    const warning = unresolved.length ? `Check the death effects for ${unresolved.join(', ')} in the grimoire. ` : '';
    if (await confirm(warning + dawnQuestion(night, nameOf, view.seats.filter(s => !s.isAlive).map(s => s.id)))) act(async () => { await flushSaves(); await post('dawn'); });
  }

  // The server refuses dawn for the same rows, so a tap can never skip one that has only just come in.
  const unread = night.rows.filter((r): r is NightRowCharacter => r.kind === 'character' && !!r.review && !r.review.done);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg">{phaseName(night.phase)}</h2>
          {night.isNight && night.promptsOpen && (
            <p className="text-mist">
              {night.progress.submitted} / {night.progress.total} chosen
              {night.progress.waitingOnSeatIds.length > 0 && (
                <> · waiting on <span className="text-parchment">{night.progress.waitingOnSeatIds.map(nameOf).join(', ')}</span></>
              )}
            </p>
          )}
          {night.isNight && !night.promptsOpen && <p className="text-mist">When everyone has seen their role, send the night prompts.</p>}
          {!night.isNight && night.canDusk && (
            <p className="text-mist">
              {view.game.playMode === 'online'
                ? 'Players talk in the chat and vote on their phones. When the day ends, start the night.'
                : 'Run the day at the table. When it ends, start the night.'}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          {night.canDusk && (
            <Button block={false} onClick={async () => {
              const role = view.characters.find(c => moduleOrNull(c.id)?.finalThreeWin)?.name;
              const condition = role ? `Three players are alive, the ${role} is one of them and nobody was executed today`
                : 'Three players are alive and nobody was executed today';
              const warning = view.day?.noExecutionWarning;
              const ok = warning
                ? await confirm(`The ${charName(warning)} is active. Evil wins if today ends without an execution. Continue to night?`, 'Go to night')
                : view.end.mayorHint
                ? await confirm(`${condition}: by the rules good wins now. Go to night anyway?`, 'Go to night')
                : await confirm('Dusk: send every phone its night prompt?');
              if (ok) act(() => post('dusk'));
            }}>Dusk: send prompts</Button>
          )}
          {night.canDawn && (
            <Button block={false} variant="ghost" onClick={dawn} disabled={unread.length > 0} aria-describedby={unread.length ? 'dawn-waits' : undefined}>Dawn</Button>
          )}
        </div>
      </div>
      {night.canDawn && unread.length > 0 && (
        <p id="dawn-waits" className="mt-2 text-ember">
          Before dawn, read or confirm: {listed(unread.map(r => `${charName(r.actingAs)} (${nameOf(r.seatId)})`))}.
        </p>
      )}

      {/* Dawn waits for these, so one without a row of its own must still be releasable. */}
      {night.held.filter(h => !night.rows.some(r => r.kind === 'character' && r.seatId === h.seatId)).map(h => (
        <HeldPrompt key={h.seatId} held={h} view={view} nameOf={nameOf} charName={charName} act={act} post={post} />
      ))}

      {night.isNight && view.seats.filter(s => !night.rows.some(r => r.kind === 'character' && r.seatId === s.id)).map(s => (
        <OwnDeathButton key={s.id} seat={s} view={view} act={act} post={post} />
      ))}

      {night.rows.length > 0 && (
        <ol className="mt-4 flex flex-col gap-2">
          {night.rows.map((row, i) =>
            row.kind === 'special' ? (
              <li key={`s${i}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gold/10 px-3 py-2 font-display text-sm tracking-wider text-mist">
                <span>{STEP_LABEL[row.step] ?? row.step}</span>
                {(row.step === 'minion_info' || row.step === 'demon_info') && row.sent && (
                  <span className="font-body text-base tracking-normal">Shown on their role cards</span>
                )}
              </li>
            ) : (
              <CharacterRow key={`${row.seatId}-${row.actingAs}-${!!row.repeat}-${!!row.afterSwap}`} row={row} nameOf={nameOf} charName={charName}
                teamOf={id => view.characters.find(c => c.id === id)?.team ?? ''} post={post} act={act} view={view} />
            ),
          )}
        </ol>
      )}
    </Card>
  );
}

function CharacterRow({ row, nameOf, charName, teamOf, post, act, view }: {
  row: NightRowCharacter;
  nameOf: (id: string | null) => string;
  charName: (id: string) => string;
  teamOf: (id: string) => string;
  post: (path: string, body?: unknown) => Promise<unknown>;
  act: Act;
  view: StView;
}) {
  const confirm = useConfirm();
  const [messaging, setMessaging] = useState(false);
  const shown = row.actingAs !== row.characterId ? row.actingAs : null;
  const night = view.night as NightView;
  const held = night.held.find(h => h.seatId === row.seatId);
  const source = view.seats.find(seat => seat.id === row.seatId);
  const confirmed = !!row.review?.confirmed;
  return (
    <li className={`rounded-xl border bg-dusk/50 p-3 ${row.review && !row.review.done ? 'border-ember' : row.poisonedBy ? 'border-ember/60' : 'border-gold/20'}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-lg">
          <span className={`font-display ${teamStyle[teamOf(row.isDrunk ? row.characterId : row.actingAs)] ?? ''}`}>
            {charName(row.isDrunk ? row.characterId : row.actingAs)}
          </span>
          {row.isDrunk && shown && <span className="text-sm text-mist"> (thinks {charName(shown)})</span>}
          <span className="text-mist"> · {nameOf(row.seatId)}</span>
          {row.repeat && !shown && <span className="text-sm text-gold"> · Second use</span>}
          {source?.retainedBy && <span className="text-sm text-gold"> · Keeps ability</span>}
          {row.drunkAtTurn && !row.isDrunk && <span className="text-sm text-ember"> · Impaired by drunkenness</span>}
        </p>
        <PoisonControl row={row} onSet={poisoned => act(() => post('poison', { seatId: row.seatId, poisoned }))} />
      </div>

      {row.hints.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-sm text-mist">{row.hints.map(h => <li key={h}>{h}</li>)}</ul>
      )}

      <Affected row={row} nameOf={nameOf} charName={charName} />

      <div className="mt-2 flex flex-wrap items-center gap-x-4 text-parchment">
        {row.trigger ? null : !row.realPrompt ? (
          <span className="text-mist">Nothing to choose tonight</span>
        ) : row.submission ? (
          <>
            <span>Chose <span className="font-display text-gold">{chosen(row.submission, nameOf, charName)}</span></span>
            {!row.kill?.locked && !row.step?.locked && !row.gainedAbility && !(row.step?.automatic && row.step.confirmed?.roleChanges.length) && (
              <button className="min-h-12 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline"
                onClick={async () => {
                  const undo = row.kill?.confirmed ? ' This also undoes the confirmed kill.' : row.step?.confirmed ? ' This also undoes the confirmed result.' : '';
                  if (await confirm(`Let ${nameOf(row.seatId)} choose again?${undo}`)) {
                    act(() => post('reopen', { seatId: row.seatId, kind: row.afterSwap ? 'after_swap' : row.repeat ? 'repeat' : 'dusk' }));
                  }
                }}>
                Reopen
              </button>
            )}
          </>
        ) : (
          !held && <span className="text-mist">Waiting for their choice…</span>
        )}
        {row.review && !row.review.mustConfirm && (row.review.done
          ? <span className="text-sm text-mist">✓ {confirmed ? 'Confirmed' : 'Understood'}</span>
          : <Button block={false} onClick={() => act(() => post('understand', { seatId: row.seatId, key: row.review!.key }))}>I understand</Button>)}
      </div>
      {row.review && !row.review.mustConfirm && !confirmed && (row.kill || (row.step && !row.step.automatic)) && (
        <p className="mt-1 text-sm text-mist">
          {row.review.done ? 'Not confirmed, so nothing happens at dawn. You can still confirm it.' : 'Confirm what happens below. With only “I understand”, nothing happens.'}
        </p>
      )}
      {held && <HeldPrompt held={held} view={view} nameOf={nameOf} charName={charName} act={act} post={post} />}

      {view.seats.filter(s => s.id === row.seatId).map(s => <OwnDeathButton key={s.id} seat={s} view={view} act={act} post={post} />)}

      {row.kill && <KillBox row={row} nameOf={nameOf} view={view} act={act} post={post} />}
      {row.toldAtDawn.map(id => <p key={id} className="mt-2 text-sm text-mist">{nameOf(id)} learns this choice at dawn.</p>)}
      {row.step && <StepBox row={row} actor={charName(row.actingAs)} names={{ nameOf, charName, isGood: id => view.seats.find(s => s.id === id)?.alignment === 'good', night: night.phase }} act={act} post={post} />}
      {!row.step && !!row.happens?.length && <HappensBox row={row} nameOf={nameOf} />}
      {row.diedTonight && !row.kill && !row.raven && !(row.demonDeathReading && row.happens) && (
        <p className="mt-2 rounded-lg border border-blood-bright/40 bg-ink/60 px-3 py-2 text-sm text-parchment">
          {row.demonDeathReading ? 'Killed by the Demon. Send two names privately.' : view.storytellerRulings
            ? 'Died tonight. Check any death ability before dawn.' : 'Died tonight, so they get no information.'}
        </p>
      )}
      {view.storytellerRulings && !row.info && !row.raven && (
        <details className="mt-2" onToggle={event => setMessaging(event.currentTarget.open)}>
          <summary className="cursor-pointer text-sm text-gold">Message {nameOf(row.seatId)} privately</summary>
          {messaging && <StorytellerThread path={`/api/games/${view.game.id}/st/storyteller`} seatId={row.seatId} />}
        </details>
      )}
      {row.info && <InfoBox row={row} view={view} act={act} post={post} />}
      {row.trigger && !row.raven?.answer && <TriggerBox row={row} nameOf={nameOf} act={act} post={post} />}
      {row.raven && <RavenPreset row={row} view={view} act={act} post={post} />}
    </li>
  );
}

/** What changes a player's info or ability tonight, said in full, with the true answer beside it. */
function Affected({ row, nameOf, charName }: { row: NightRowCharacter; nameOf: (id: string | null) => string; charName: (id: string) => string }) {
  const { info } = row;
  const registers = info?.registers ?? [];
  if (!row.affected?.length && !registers.length && !info?.outdated) return null;
  return (
    <div className="mt-2 rounded-lg border border-ember/60 bg-ember/10 p-3 text-parchment">
      <p className="font-display text-sm uppercase tracking-[0.2em] text-gold">Watch out</p>
      {row.affected?.map(c => <p key={`${c.kind}-${c.by}`} className="mt-1">{conditionSentence(c, row.seatId, { nameOf, charName })}</p>)}
      {info?.trueText && <p className="mt-1">The true answer: <span className="italic">&ldquo;{info.trueText}&rdquo;</span></p>}
      {registers.map(r => (
        <p key={r.seatId} className="mt-1">
          {nameOf(r.seatId)} is the {charName(r.characterId)}, who can count as {r.asEvil ? 'evil' : 'good'}.{' '}
          {r.reading ? <>Counted that way, the answer is <span className="italic">&ldquo;{r.reading}&rdquo;</span> Either one counts as true.</> : 'Another answer can also be right.'}
        </p>
      ))}
      {info?.outdated && <p className="mt-1">The answer you saved was true before, and is not now. The app will not change it for you.</p>}
    </div>
  );
}

/** "<Name> dies", for a living player whose own ability can kill them at any moment (the Tinker). Nothing for anyone else. */
export function OwnDeathButton({ seat, view, act, post }: {
  seat: StView['seats'][number]; view: StView; act: Act; post: (path: string, body?: unknown) => Promise<unknown>;
}) {
  const confirm = useConfirm();
  if (!seat.diesAnytime || !seat.isAlive) return null;
  const character = view.characters.find(c => c.id === seat.currentCharacterId)?.name ?? '';
  const when = view.day ? 'The table shows it now.' : 'The table and the phones show it at dawn.';
  return (
    <Button className="mt-2" block={false} variant="ghost" onClick={async () => {
      if (await confirm(`${seat.displayName} dies by the ${character}’s own ability? ${when}`)) {
        act(() => post('death', { seatId: seat.id, abilityOfSeatId: seat.id }));
      }
    }}>
      {seat.displayName} dies ({character})
    </Button>
  );
}

/** A prompt hidden until another player has chosen (the Demon's, for the Lunatic): what it waits for, and the way to let it through. */
function HeldPrompt({ held, view, nameOf, charName, act, post }: {
  held: NightView['held'][number]; view: StView; nameOf: (id: string | null) => string; charName: (id: string) => string; act: Act;
  post: (path: string, body?: unknown) => Promise<unknown>;
}) {
  const first = view.seats.find(s => s.id === held.waitsForSeatId);
  return (
    <div className="mt-2 rounded-lg border border-ember/60 bg-ember/10 p-3">
      <p>
        {nameOf(held.seatId)}’s prompt is hidden until {nameOf(held.waitsForSeatId)} (the {charName(first?.currentCharacterId ?? '')}) has chosen.
        Release it to go on without them: dawn waits until then.
      </p>
      <Button className="mt-2" block={false} variant="ghost" onClick={() => act(() => post('release', { seatId: held.seatId }))}>
        Release the Demon’s prompt
      </Button>
    </div>
  );
}

function PoisonControl({ row, onSet }: { row: NightRowCharacter; onSet: (v: boolean | null) => void }) {
  const options: { value: boolean | null; label: string }[] = [
    { value: null, label: row.poisonedBy && row.poisonedBy !== 'storyteller' ? 'Auto: poisoned' : 'Auto' },
    { value: true, label: 'Poisoned' },
    { value: false, label: 'Healthy' },
  ];
  return (
    <div role="group" aria-label="Poisoned tonight" className="flex overflow-hidden rounded-lg border border-gold/30 text-sm">
      {options.map(o => {
        const on = row.poisonOverride === o.value;
        return (
          <button key={String(o.value)} onClick={() => onSet(o.value)} aria-pressed={on}
            className={`min-h-10 px-3 ${on ? (o.value === false ? 'bg-azure/30' : o.value === true || row.poisonedBy ? 'bg-ember/40' : 'bg-gold/20') : 'text-mist hover:text-parchment'}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

interface KillNames { demon: string; protector?: string; survivor?: string; redirector?: string }

function describe(s: KillSuggestion, demonSeatId: string, targetSeatId: string, nameOf: (id: string | null) => string, names: KillNames): string {
  switch (s.outcome) {
    case 'poisoned_no_effect': return `The ${names.demon} is poisoned: nobody dies.`;
    case 'blocked_by_monk': return `${nameOf(targetSeatId)} is protected by ${names.protector ? `the ${names.protector}` : 'an ability'}.`;
    case 'blocked_by_soldier': return `${nameOf(targetSeatId)} ${names.survivor ? `is the ${names.survivor} and ` : ''}survives.`;
    case 'recorded': return `${nameOf(targetSeatId)} is already dead: nothing happens.`;
    default:
      if (s.diedSeatId === demonSeatId) {
        const next = s.newImpSeatId ? `${nameOf(s.newImpSeatId)} becomes` : 'no Minion is left to become';
        return `The ${names.demon} chose themself. ${nameOf(demonSeatId)} dies; ${next} the ${names.demon}.`;
      }
      return `${nameOf(s.diedSeatId)} dies.${s.mayorTargeted ? ` ${names.redirector ? `They are the ${names.redirector}: you` : 'You'} may choose someone else to die.` : ''}`;
  }
}

function KillBox({ row, nameOf, view, act, post }: {
  row: NightRowCharacter; nameOf: (id: string | null) => string; view: StView; act: Act; post: (path: string, body?: unknown) => Promise<unknown>;
}) {
  const kill = row.kill!;
  const [editing, setEditing] = useState(false);
  if (!kill.suggestion || !row.submission) return null;
  const target = row.submission.targetSeatIds[0];
  const charName = (id: string) => view.characters.find(c => c.id === id)?.name;
  // The legacy kill outcome identifies a named blocker by appending its character id.
  const blockerName = (outcome: KillOutcome) => view.characters.find(c => `blocked_by_${c.id}` === outcome)?.name;
  const names: KillNames = {
    demon: charName(row.actingAs) ?? 'Demon',
    protector: blockerName('blocked_by_monk'),
    survivor: blockerName('blocked_by_soldier'),
    redirector: view.characters.find(c => {
      const ability = moduleOrNull(c.id);
      return ability?.finalThreeWin && ability.preventsDeath;
    })?.name,
  };
  const outcomeLabels: Record<KillOutcome, string> = {
    kill_succeeded: 'The target dies',
    blocked_by_monk: names.protector ? `Blocked by the ${names.protector}` : 'Blocked by protection',
    blocked_by_soldier: names.survivor ? `The ${names.survivor} survives` : 'The target survives',
    mayor_redirect: names.redirector ? `${names.redirector}: redirect the attack` : 'Redirect the attack',
    poisoned_no_effect: `${names.demon} poisoned or drunk: no kill`,
    recorded: 'No effect',
  };

  if (kill.confirmed && !editing) {
    const c = kill.confirmed;
    const woken = view.night?.rows.find(r => r.kind === 'character' && (r.trigger?.state === 'sent' || r.trigger?.state === 'submitted'));
    const wokenName = woken?.kind === 'character' ? charName(woken.actingAs) : undefined;
    if (kill.saveAtDawn) {
      const victim = kill.saveAtDawn.diedSeatId;
      return (
        <p className="mt-2 text-gold">
          {victim ? `Dawn will record ${nameOf(victim)} as the victim, ` : 'The attack was stopped. Dawn will '}
          keep {nameOf(c.diedSeatId)} alive and cancel their {wokenName ? `${wokenName} ` : ''}reading.
        </p>
      );
    }
    return (
      <div className="mt-3 rounded-lg border border-gold/30 bg-ink/50 p-3">
        <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">{kill.outOfDate ? 'Check the kill again' : 'Kill confirmed'}</p>
        {kill.outOfDate && <p className="mt-1 text-ember">A night choice changed. Review the result before dawn.</p>}
        <p className="mt-1">
          {c.redirectSeatId && <>Redirected to {nameOf(c.redirectSeatId)} · </>}
          {c.diedSeatId ? <><span className="text-blood-bright">{nameOf(c.diedSeatId)}</span> dies</> : outcomeLabels[c.outcome]}
          {c.outcome === 'mayor_redirect' && <> (instead of the {names.redirector ?? 'chosen player'})</>}
          {c.newImpSeatId && <> · {nameOf(c.newImpSeatId)} becomes the {names.demon}</>}
        </p>
        {kill.locked ? (
          <p className="mt-1 text-sm text-mist">{wokenName ? `Locked: the ${wokenName} has been woken.` : 'Locked: a triggered prompt has been sent.'}</p>
        ) : (
          <button className="min-h-12 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline" onClick={() => setEditing(true)}>Change</button>
        )}
      </div>
    );
  }
  return (
    <KillForm key={JSON.stringify([kill.suggestion, kill.starpassSeatIds])} suggestion={kill.suggestion}
      confirmed={kill.outOfDate ? null : kill.confirmed} starpassSeatIds={kill.starpassSeatIds ?? []} demonSeatId={row.seatId}
      target={target} demonName={names.demon} outcomeLabels={outcomeLabels} view={view}
      description={describe(kill.suggestion, row.seatId, target, nameOf, names)}
      onConfirm={body => act(async () => { await post('kill', body); setEditing(false); })} />
  );
}

function KillForm({ suggestion, confirmed, starpassSeatIds, demonSeatId, target, demonName, outcomeLabels, description, view, onConfirm }: {
  confirmed: NonNullable<NightRowCharacter['kill']>['confirmed'];
  starpassSeatIds: string[];
  suggestion: KillSuggestion; demonSeatId: string; target: string; demonName: string;
  outcomeLabels: Record<KillOutcome, string>; description: string; view: StView;
  onConfirm: (body: { outcome: KillOutcome; diedSeatId: string | null; newImpSeatId: string | null }) => void;
}) {
  // "Change" starts from what was confirmed; a first confirm starts from the suggestion.
  const [outcome, setOutcome] = useState<KillOutcome>(confirmed?.redirectSeatId ? 'mayor_redirect' : confirmed?.outcome ?? suggestion.outcome);
  const [redirect, setRedirect] = useState(confirmed?.redirectSeatId ?? (confirmed?.outcome === 'mayor_redirect' ? confirmed.diedSeatId ?? '' : ''));
  const [newImp, setNewImp] = useState(confirmed?.newImpSeatId ?? suggestion.newImpSeatId ?? '');
  // A confirmed kill has already changed the seats (a death, a new Imp): keep those choices listed.
  const listed = (s: StView['seats'][number]) => s.isAlive || s.id === confirmed?.diedSeatId || s.id === confirmed?.newImpSeatId;
  const starpass = outcome === 'kill_succeeded' && target === demonSeatId;
  const minions = view.seats.filter(s => starpassSeatIds.includes(s.id));
  const diedSeatId = outcome === 'kill_succeeded' ? target : outcome === 'mayor_redirect' ? redirect || null : null;
  const ready = (outcome !== 'mayor_redirect' || redirect) && (!starpass || newImp || minions.length === 0);

  return (
    <div className="mt-3 rounded-lg border border-blood-bright/40 bg-blood/10 p-3">
      <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">The kill</p>
      <p className="mt-1">{description}</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <Select aria-label="Kill outcome" value={outcome} onChange={e => setOutcome(e.target.value as KillOutcome)}>
          {(Object.keys(outcomeLabels) as KillOutcome[]).map(o => <option key={o} value={o}
            disabled={(o === 'mayor_redirect' && !suggestion.mayorTargeted)
              || (o === 'kill_succeeded' && suggestion.outcome !== 'kill_succeeded')}>{outcomeLabels[o]}</option>)}
        </Select>
        {outcome === 'mayor_redirect' && (
          <Select aria-label="Who dies instead" value={redirect} onChange={e => setRedirect(e.target.value)}>
            <option value="">Redirect to whom?</option>
            {view.seats.filter(s => s.id !== demonSeatId && s.id !== target).map(s => (
              <option key={s.id} value={s.id}>{s.displayName}{listed(s) ? '' : ' (dead)'}</option>
            ))}
          </Select>
        )}
        {starpass && minions.length > 0 && (
          <Select aria-label={`New ${demonName}`} value={newImp} onChange={e => setNewImp(e.target.value)}>
            <option value="">Who becomes the {demonName}?</option>
            {minions.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
          </Select>
        )}
      </div>
      <Button className="mt-3" block={false} disabled={!ready}
        onClick={() => onConfirm({ outcome, diedSeatId, newImpSeatId: starpass ? newImp || null : null })}>
        Confirm kill
      </Button>
    </div>
  );
}

function TriggerBox({ row, nameOf, act, post }: {
  row: NightRowCharacter; nameOf: (id: string | null) => string; act: Act; post: (path: string, body?: unknown) => Promise<unknown>;
}) {
  const confirm = useConfirm();
  const t = row.trigger!;
  return (
    <div className="mt-2">
      {t.state === 'not_triggered' && <p className="text-mist">Wakes only if killed tonight.</p>}
      {t.state === 'ready' && (
        <Button block={false} onClick={() => act(() => post('trigger', { seatId: row.seatId }))}>
          Wake {nameOf(row.seatId)}: send their prompt
        </Button>
      )}
      {t.state === 'sent' && <p className="text-mist">Prompt sent · waiting for their choice…</p>}
      {t.state === 'submitted' && t.submission && (
        <p className="flex flex-wrap items-center gap-x-4">
          <span>Chose <span className="font-display text-gold">{t.submission.targetSeatIds.map(nameOf).join(' & ')}</span></span>
          <button className="min-h-12 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline"
            onClick={async () => { if (await confirm(`Let ${nameOf(row.seatId)} choose again?`)) act(() => post('reopen', { seatId: row.seatId, kind: 'triggered' })); }}>
            Reopen
          </button>
        </p>
      )}
    </div>
  );
}
