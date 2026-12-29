'use client';

import { useState } from 'react';
import { Button, Card, Select } from '@/components/ui';
import { useConfirm } from '@/components/ui/Confirm';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import { slayerShooter, slayerShot, type DaySeat } from '@/lib/rules/day';
import { api } from '@/lib/client/api';
import { DayTimer } from './DayTimer';
import { ExileBox } from './ExileBox';
import { OwnDeathButton } from './NightPanel';
import { characterForSeat, daySeatsOf, swFor as scarletWomanFor, takeoverLabel } from './scarlet';
import type { DayView, NominationView, StView } from './types';

type Act = (fn: () => Promise<unknown>) => Promise<void>;

const CAUSE: Record<string, string> = {
  execution: 'executed', other: 'died', exile: 'exiled',
  demon_kill: 'killed by the Demon (marked late)', ability: 'died by their own ability',
};

/** After a name: dead for the table, whether really or not. */
const markOf = (s: StView['seats'][number]) => (s.isAlive && !s.looksDead ? '' : ' †');

/** The day, logged in a few taps: nominations, votes, the block, the execution, and public abilities. */
export function DayPanel({ view, act, offsetMs }: { view: StView; act: Act; offsetMs: number }) {
  const confirm = useConfirm();
  const day = view.day as DayView;
  const gameId = view.game.id;
  const post = (path: string, body: unknown) => api(`/api/games/${gameId}/st${path}`, { method: 'POST', body });
  const nameOf = (id: string | null) => id === null ? 'Storyteller' : view.seats.find(s => s.id === id)?.displayName
    ?? view.departedSeats?.find(s => s.id === id)?.displayName ?? '—';
  const daySeats = daySeatsOf(view);
  /** The Scarlet Woman's seat if she would take over from this Demon dying now. */
  const swFor = (seatId: string) => scarletWomanFor(view, seatId);

  const alive = view.seats.filter(s => s.isAlive);
  const nominators = alive.filter(s => !s.looksDead);
  const nominatedBy = new Set(day.nominations.map(n => n.nominatorSeatId));
  const nominated = new Set(day.nominations.map(n => n.nomineeSeatId));
  const block = day.nominations.find(n => n.onTheBlock && !n.executed && !!n.additionalExecution === day.executionDone);
  const needsChoice = day.execution?.needsChoice === 'survives';
  const shotCharacter = view.characters.find(c => moduleOrNull(c.id)?.dayShot)?.name;
  const nominationCharacter = view.characters.find(c => moduleOrNull(c.id)?.onNominated)?.name;
  const twinName = characterForSeat(view, day.twins?.holderSeatId ?? '')?.name;
  const twinHolder = day.twins?.holderSeatId;
  const twinIds = day.twins ? [day.twins.evilSeatId, day.twins.goodSeatId] : [];
  const twinNames = [...twinIds].sort((a, b) => Number(b === twinHolder) - Number(a === twinHolder)).map(id => (id === twinHolder ? `${nameOf(id)} (${twinName})` : nameOf(id))).join(' and ');
  const bothTwinsLive = twinIds.every(id => alive.some(s => s.id === id));
  const causeLabels: Record<string, string> = {
    ...CAUSE,
    ...(view.storytellerRulings ? { ability: 'died to an ability', demon_kill: 'killed by the Demon' } : {}),
    slayer_shot: shotCharacter ? `shot by the ${shotCharacter}` : 'shot',
    virgin_trigger: nominationCharacter ? `executed by the ${nominationCharacter}` : 'executed after a nomination',
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg">Day {day.phase.slice(1)}</h2>
          <p className="text-mist">{day.aliveCount} alive · Votes needed: {day.threshold}</p>
        </div>
        {day.playMode === 'online' ? (
          <p className="text-sm text-mist">Online · players vote on their phones</p>
        ) : (
        <div role="group" aria-label="Logging level" className="flex overflow-hidden rounded-lg border border-gold/30 text-sm">
          {(['light', 'full'] as const).map(l => (
            <button key={l} aria-pressed={day.loggingLevel === l} onClick={() => act(() => post('/logging', { level: l }))}
              className={`min-h-10 px-3 ${day.loggingLevel === l ? 'bg-gold/20 text-parchment' : 'text-mist hover:text-parchment'}`}>
              {l === 'light' ? 'Vote counts' : 'Every vote'}
            </button>
          ))}
        </div>
        )}
      </div>

      <DayTimer view={view} act={act} offsetMs={offsetMs} />

      {day.masterVotes?.map(({ seatId, masterSeatId }) => (
        <p key={seatId} className="mt-3 rounded-lg border border-gold/25 p-3">
          {nameOf(seatId)} may only vote if {nameOf(masterSeatId)} votes too. Count the votes as cast.
        </p>
      ))}

      {day.noExecutionWarning && (
        <p className="mt-3 rounded-lg border border-ember/50 bg-ember/10 p-3 text-parchment">
          The {view.characters.find(c => c.id === day.noExecutionWarning)?.name} is active. Evil wins if today ends without an execution. Exile does not count.
        </p>
      )}
      {day.twins && (day.twins.sameSide || alive.some(s => s.id === day.twins!.goodSeatId)) && (
        <p className={`mt-3 rounded-lg border p-3 ${day.twins.sameSide ? 'border-ember/50 bg-ember/10' : 'border-gold/25'}`}>
          {day.twins.sameSide
            ? `${twinNames} are on the same side now. Choose a new twin and message them both.`
            : `Twins: ${twinNames}. ${goodTwinWarning(day, day.twins.goodSeatId, nameOf) || `The ability does not work now: the ${twinName} is drunk or poisoned.`}${day.impairedSeatIds.includes(day.twins.holderSeatId) || !bothTwinsLive ? '' : 'Good cannot win while both live.'}`}
        </p>
      )}
      {day.nightChoices?.map((choice, i) => {
        const target = nameOf(choice.targetSeatId);
        const cursed = choice.kind === 'curse';
        const triggered = cursed && nominatedBy.has(choice.targetSeatId) && alive.some(s => s.id === choice.targetSeatId);
        const claim = view.characters.find(c => c.id === choice.characterId)?.name;
        const source = nameOf(choice.seatId);
        return (
          <div key={i} className="mt-3 rounded-lg border border-gold/25 p-3">
            <p>{cursed ? `${source} cursed ${target}. ${triggered ? 'They nominated and die. The nomination stands.' : 'They die if they nominate.'}`
              : `${source} chose ${target} to claim ${claim} today.`}</p>
            {(triggered || (!cursed && !day.executionDone)) && (
              <Button className="mt-2" block={false} variant="ghost" onClick={async () => {
                if (!(await confirm(cursed ? `Record ${target}’s death?` : `Execute ${target} for breaking the claim?`))) return;
                const outcome = cursed ? { kind: 'death', cause: 'ability' } : { kind: 'execution' };
                await act(() => post('/rulings', { phase: day.phase, ...outcome, seatId: choice.targetSeatId, sourceSeatId: choice.seatId }));
              }}>{cursed ? 'Record curse death' : 'Record execution'}</Button>
            )}
          </div>
        );
      })}

      {day.extraDay && (
        <p className="mt-3 rounded-lg border border-gold/30 bg-gold/10 p-3 text-gold">
          Extra day through dusk on Day {day.extraDay.endsOnPhase.slice(1)}.
        </p>
      )}

      {day.diedLastNightSeatIds.length > 0 && (
        <p className="mt-2">Died last night: <span className="text-blood-bright">{day.diedLastNightSeatIds.map(nameOf).join(', ')}</span></p>
      )}

      {(!day.executionDone || day.butcherSeatId) && (
        <NewNomination
          storytellerOnly={day.bishopNeedsNominee !== undefined}
          nominators={nominators.filter(s => day.butcherSeatId ? s.id === day.butcherSeatId : !nominatedBy.has(s.id))}
          nominees={view.seats.filter(s => !s.travellerRole && (day.butcherSeatId || !nominated.has(s.id)))}
          onNominate={(a, b) => act(() => post('/nominate', { nominatorSeatId: a, nomineeSeatId: b }))}
        />
      )}
      {day.bishopNeedsNominee && <p className="mt-2 text-gold">Nominate a player on the other side from the Bishop before dusk.</p>}
      {day.butcherSeatId && <p className="mt-2 text-gold">The Butcher may make their extra nomination now.</p>}

      {day.nominations.length > 0 && (
        <ol className="mt-4 flex flex-col gap-2">
          {day.nominations.map(n => (
            <NominationRow key={`${n.id}:${(n.yesSeatIds ?? []).join(',')}`} n={n} onBlock={n.id === block?.id}
              view={view} day={day} nameOf={nameOf} act={act} post={post} />
          ))}
        </ol>
      )}

      {block && (
        <ExecuteBox key={`${block.id}:${needsChoice}`} n={block} day={day} view={view} nameOf={nameOf}
          needsChoice={needsChoice}
          scapegoat={day.scapegoatSeatId}
          swSeatId={day.executionScarletWomanSeatId === undefined ? swFor(block.nomineeSeatId) : day.executionScarletWomanSeatId}
          onExecute={(sw, survives, substituteSeatId) => act(() => post('/execute', { nominationId: block.id, scarletWomanTakesOver: sw, survives, substituteSeatId }))} />
      )}
      {day.executionDone && <p className="mt-3 text-mist">Today&apos;s execution is done.</p>}

      <ExileBox view={view} day={day} nameOf={nameOf} onExile={async body => {
        let saved = false;
        await act(async () => { await post('/exile', body); saved = true; });
        return saved;
      }} />

      {day.gossipStatements?.map(({ seatId, result }) => {
        const label = `${characterForSeat(view, seatId)?.name ?? 'Public'} statement`;
        return nominators.some(s => s.id === seatId) ? (
          <label key={seatId} className="mt-4 block rounded-lg border border-gold/20 p-3 text-sm">
            {nameOf(seatId)} · {label}
            <Select className="mt-1" aria-label={label} value={result ?? ''}
              onChange={e => act(() => post('/gossip', { seatId, result: e.target.value || null }))}>
              <option value="">No statement</option>
              <option value="gossip_true">True</option>
              <option value="gossip_false">False</option>
              <option value="gossip_unsure">Not sure</option>
            </Select>
          </label>
        ) : result !== null && (
          <div key={seatId} className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gold/20 p-3 text-sm">
            <span>{nameOf(seatId)} · {label}</span>
            <Button block={false} variant="ghost" className="font-body"
              onClick={() => act(() => post('/gossip', { seatId, result: null }))}>
              Clear statement
            </Button>
          </div>
        );
      })}
      {day.moonchildPicks?.map(({ seatId, targetSeatId }) => {
        const label = `${characterForSeat(view, seatId)?.name ?? 'Day ability'} pick`;
        return (
          <label key={seatId} className="mt-4 block rounded-lg border border-gold/20 p-3 text-sm">
            {nameOf(seatId)} · {label}
            <Select className="mt-1" aria-label={label} value={targetSeatId ?? ''}
              onChange={e => act(() => post('/moonchild', { seatId, targetSeatId: e.target.value || null }))}>
              <option value="">{targetSeatId ? 'Clear pick' : 'Choose a living player…'}</option>
              {targetSeatId && !nominators.some(s => s.id === targetSeatId) && (
                <option value={targetSeatId} disabled>{nameOf(targetSeatId)} (now dead)</option>
              )}
              {nominators.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
            </Select>
          </label>
        );
      })}

      <SlayerBox view={view} day={day} daySeats={daySeats} swFor={swFor} nameOf={nameOf}
        onShoot={body => act(() => post('/slayer', body))} />
      {day.shotsToday.length > 0 && (
        <ul className="mt-2 flex flex-col">
          {day.shotsToday.map(s => (
            <li key={s.abilityId} className="flex items-center justify-between gap-2">
              <span>{nameOf(s.shooterSeatId)} shot {nameOf(s.targetSeatId)} <span className="text-mist">{s.hit ? '(hit)' : '(miss)'}</span></span>
              <button className="min-h-12 px-2 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline"
                onClick={() => act(() => post('/slayer-undo', { abilityId: s.abilityId }))}>
                Undo
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 border-t border-gold/15 pt-3">
        <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">Deaths today</p>
        {day.deathsToday.length === 0 ? <p className="text-mist">None yet.</p> : (
          <ul className="mt-1 flex flex-col">
            {day.deathsToday.map(d => (
              <li key={d.deathId} className="flex items-center justify-between gap-2">
                <span>{nameOf(d.seatId)} <span className="text-mist">{causeLabels[d.cause] ?? d.cause}</span></span>
                <button className="min-h-12 px-2 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline"
                  onClick={() => act(() => post('/death-undo', { deathId: d.deathId }))}>
                  Undo
                </button>
              </li>
            ))}
          </ul>
        )}
        {alive.map(s => <OwnDeathButton key={s.id} seat={s} view={view} act={act} post={(path, body) => post(`/${path}`, body)} />)}
        <OtherDeath seats={alive} view={view} swFor={swFor}
          onDeath={(id, sw) => act(() => post('/death', { seatId: id, scarletWomanTakesOver: sw }))} />
      </div>
    </Card>
  );
}

/** What executing this player does if they are the good twin, or ''. */
function goodTwinWarning(day: DayView, seatId: string, nameOf: (id: string) => string): string {
  return day.twins?.goodSeatId === seatId && !day.twins.sameSide && !day.impairedSeatIds.includes(day.twins.holderSeatId) ? `If ${nameOf(seatId)} is executed, evil wins. ` : '';
}

function NewNomination({ nominators, nominees, onNominate, storytellerOnly }: {
  nominators: StView['seats']; nominees: StView['seats']; onNominate: (a: string | null, b: string) => void;
  storytellerOnly: boolean;
}) {
  const [by, setBy] = useState('');
  const [of, setOf] = useState('');
  return (
    <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
      {storytellerOnly ? <p className="self-center text-mist">Storyteller nominates</p> : <Select aria-label="Nominator" value={by} onChange={e => setBy(e.target.value)}>
        <option value="">Who nominates?</option>
        {nominators.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
      </Select>}
      <Select aria-label="Nominee" value={of} onChange={e => setOf(e.target.value)}>
        <option value="">Who is nominated?</option>
        {nominees.map(s => <option key={s.id} value={s.id}>{s.displayName}{markOf(s)}</option>)}
      </Select>
      <Button block={false} disabled={(!storytellerOnly && !by) || !of}
        onClick={() => { onNominate(storytellerOnly ? null : by, of); setBy(''); setOf(''); }}>Nominate</Button>
    </div>
  );
}

function NominationRow({ n, onBlock, view, day, nameOf, act, post }: {
  onBlock: boolean;
  n: NominationView; view: StView; day: DayView; nameOf: (id: string | null) => string; act: Act; post: (path: string, body: unknown) => Promise<unknown>;
}) {
  const voters = view.seats.filter(s => n.yesSeatIds?.includes(s.id) || (day.travellerVoters
    ? day.travellerVoters.eligible.includes(s.id) : (s.isAlive && !s.looksDead) || !s.ghostVoteUsed));
  const [yes, setYes] = useState<string[]>(n.yesSeatIds ?? []);
  const fullSaved = JSON.stringify([...(n.yesSeatIds ?? [])].sort()) === JSON.stringify([...yes].sort());
  const tally = fullSaved ? n.voteCount : yes.reduce((total, id) => total + (day.voteWeights?.[id] ?? 1), 0);
  const virginTriggered = n.virgin?.recorded === 'virgin_triggered';
  const canTrigger = !!n.virgin && (n.virgin.triggers || n.virgin.registrationPossible);
  const rulingPending = canTrigger && !n.virgin?.recorded;
  const canVote = !rulingPending && !virginTriggered && (!day.executionDone || n.additionalExecution || n.executed);
  const virginDeath = virginTriggered && day.deathsToday.some(d => d.cause === 'virgin_trigger' && d.seatId === n.nominatorSeatId);
  const nominee = characterForSeat(view, n.nomineeSeatId)?.name ?? 'nominee';
  const nominator = n.nominatorSeatId ? characterForSeat(view, n.nominatorSeatId)?.name : undefined;
  const nomineeLeft = view.departedSeats?.some(seat => seat.id === n.nomineeSeatId);
  const recordTrigger = (triggered: boolean) => act(() => post('/virgin', { nominationId: n.id, triggered }));
  return (
    <li className={`rounded-xl border bg-dusk/50 p-3 ${n.onTheBlock ? 'border-blood-bright/70' : 'border-gold/20'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-lg">{nameOf(n.nominatorSeatId)} <span className="text-mist">→</span> <span className="font-display text-gold">{nameOf(n.nomineeSeatId)}</span></p>
        <div className="flex items-center gap-2">
          {onBlock && <span className="rounded-full bg-blood/50 px-3 py-1 font-display text-xs uppercase tracking-widest">On the block</span>}
          {nomineeLeft && <span className="text-sm text-mist">Nominee left</span>}
          {n.additionalExecution && <span className="text-sm text-mist">Butcher nomination</span>}
          {n.judgment === 'fail' && <span className="text-sm text-mist">Pardoned by the Judge</span>}
          {n.executed && (
            <>
              <span className="text-sm text-blood-bright">
                {day.survivedExecutionSeatId === n.nomineeSeatId ? 'executed, survived' : 'executed'}
                {n.executedSeatId && n.executedSeatId !== n.nomineeSeatId && ` · ${nameOf(n.executedSeatId)} took their place`}
              </span>
              <button className="min-h-12 px-2 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline"
                  onClick={() => act(() => post('/execution-undo', { nominationId: n.id }))}>
                Undo
              </button>
            </>
          )}
          {!n.executed && !n.virgin?.recorded && (
            <button className="min-h-12 px-2 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline"
              onClick={() => act(() => post('/nomination-delete', { nominationId: n.id }))}>
              Delete
            </button>
          )}
        </div>
      </div>

      {canVote && n.phoneVote === 'not_started' && !n.executed && !n.judgment && !nomineeLeft && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button block={false} disabled={day.nominations.some(x => x.phoneVote === 'open')}
            onClick={() => act(() => post('/vote-start', { nominationId: n.id }))}>
            Start the vote
          </Button>
          <span className="text-sm text-mist">The phones vote in turn, 10 seconds each.</span>
        </div>
      )}
      {!canVote || n.judgment ? null : n.phoneVote === 'open' ? (
        <div className="mt-2" role="status">
          <p className="text-gold">The phones are voting… {n.liveVoteCount ?? n.yesSeatIds?.length ?? 0} yes so far · {n.threshold} needed</p>
          {n.raisedSeatIds?.map(id => <p key={id} className="text-mist">{nameOf(id)} has their hand up.</p>)}
        </div>
      ) : day.loggingLevel === 'light' && !day.travellerVoters?.namedVotesRequired ? (
        <div className="mt-2 flex items-center gap-3">
          <Button variant="ghost" block={false} className="font-body" aria-label="One vote less" disabled={n.executed || n.voteCount <= (day.minimumVoteTotal ?? 0)}
            onClick={() => act(() => post('/votes', { nominationId: n.id, delta: -1 }))}>−</Button>
          <span className="w-10 text-center font-display text-3xl text-gold">{n.voteCount}</span>
          <Button variant="ghost" block={false} className="font-body" aria-label="One vote more" disabled={n.executed}
            onClick={() => act(() => post('/votes', { nominationId: n.id, delta: 1 }))}>+</Button>
          <span className="text-sm text-mist">of {n.threshold} needed</span>
        </div>
      ) : (
        <div className="mt-2">
          <div className="flex flex-wrap gap-2">
            {voters.map(s => {
              const on = yes.includes(s.id);
              return (
                <button key={s.id} aria-pressed={on} disabled={n.executed}
                  onClick={() => setYes(y => (on ? y.filter(x => x !== s.id) : [...y, s.id]))}
                  className={`min-h-12 rounded-full border px-3 ${on ? 'border-gold bg-gold/25' : 'border-gold/25 text-mist'}`}>
                  {s.displayName}{markOf(s)}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center gap-3">
            <Button block={false} variant={fullSaved ? 'ghost' : 'primary'} disabled={n.executed}
              onClick={() => act(() => post('/votes', { nominationId: n.id, yesSeatIds: yes }))}>
              {fullSaved ? 'Saved' : 'Save votes'}
            </Button>
            <span className="text-sm text-mist">{tally} yes · {n.threshold} needed</span>
          </div>
        </div>
      )}

      {n.virgin && (
        <div className="mt-2 rounded-lg border border-azure/40 bg-azure/10 p-3">
          {n.virgin.recorded ? (
            <p className="flex flex-wrap items-center gap-x-3">
              {virginTriggered ? `The ${nominee} triggered: ${nameOf(n.nominatorSeatId)} was executed.` : `The ${nominee} had no effect.`}
              {!virginDeath && (virginTriggered || canTrigger) && (
                <button className="min-h-12 text-sm text-mist underline-offset-4 hover:text-parchment hover:underline"
                  onClick={() => recordTrigger(!virginTriggered)}>
                  {virginTriggered ? 'Change to no effect' : `Change: the ${nominee} triggers`}
                </button>
              )}
            </p>
          ) : (
            <>
              <p>
                {n.virgin.triggers ? `The ${nominee} triggers: ${nameOf(n.nominatorSeatId)} is executed.` : `The ${nominee} does nothing here.`}
                {n.virgin.registrationPossible && ` (${nominator ? `A ${nominator}` : 'The nominator'} may register as a Townsfolk: your call.)`}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button block={false} disabled={!canTrigger} variant={n.virgin.triggers ? 'primary' : 'ghost'}
                  onClick={() => recordTrigger(true)}>
                  {nominee} triggers
                </Button>
                <Button block={false} disabled={view.game.scriptId === 'trouble-brewing' && n.virgin.triggers}
                  variant={n.virgin.triggers ? 'ghost' : 'primary'}
                  onClick={() => recordTrigger(false)}>
                  No effect
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function ExecuteBox({ n, day, view, nameOf, swSeatId, needsChoice, scapegoat, onExecute }: {
  n: NominationView; day: DayView; view: StView; nameOf: (id: string) => string; swSeatId: string | null; needsChoice: boolean;
  scapegoat?: string;
  onExecute: (sw: boolean, survives?: boolean, substituteSeatId?: string) => void;
}) {
  const confirm = useConfirm();
  const [sw, setSw] = useState(swSeatId !== null);
  const automatic = view.game.scriptId === 'trouble-brewing';
  const [outcome, setOutcome] = useState('');
  const [replace, setReplace] = useState(false);
  const survives = needsChoice && outcome !== '' ? outcome === 'survives' : undefined;
  const subject = scapegoat && replace ? scapegoat : n.nomineeSeatId;
  return (
    <div className="mt-4 rounded-lg border border-blood-bright/50 bg-blood/15 p-3">
      <p>On the block: <span className="font-display text-gold">{nameOf(n.nomineeSeatId)}</span> ({n.voteCount})</p>
      {scapegoat && <label className="mt-2 flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} /> Execute {nameOf(scapegoat)} as the Scapegoat
      </label>}
      {needsChoice && !replace && (
        <div className="mt-2">
          <Select aria-label="Execution outcome" value={outcome} onChange={e => setOutcome(e.target.value)}>
            <option value="" disabled>Choose whether the player dies…</option>
            <option value="dies">Dies</option>
            <option value="survives">Survives</option>
          </Select>
          <p className="mt-1 text-sm text-mist">Other protections still apply.</p>
        </div>
      )}
      {swSeatId && survives !== true && !replace && (
        <label className="mt-2 flex min-h-12 items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-gold" disabled={automatic} checked={automatic || sw} onChange={e => setSw(e.target.checked)} />
          {takeoverLabel(view, swSeatId, n.nomineeSeatId)}
        </label>
      )}
      <Button className="mt-2" block={false} disabled={needsChoice && survives === undefined && !replace}
        onClick={async () => {
          if (await confirm(`${goodTwinWarning(day, subject, nameOf)}Execute ${nameOf(subject)}?`)) onExecute(!replace && swSeatId !== null && (automatic || sw) && survives !== true,
            replace ? undefined : survives, replace ? scapegoat : undefined);
        }}>
        Execute {nameOf(subject)}
      </Button>
    </div>
  );
}

function SlayerBox({ view, day, daySeats, swFor, nameOf, onShoot }: {
  view: StView; day: DayView; daySeats: DaySeat[]; swFor: (seatId: string) => string | null; nameOf: (id: string) => string;
  onShoot: (body: { shooterSeatId: string; targetSeatId: string; hit: boolean; scarletWomanTakesOver: boolean }) => void;
}) {
  // Only the real Slayer (or the Drunk who thinks they're the Slayer) can shoot; bluffed shots aren't logged.
  const shooter = slayerShooter(
    view.seats.map(x => ({ id: x.id, characterId: x.abilityCharacterId ?? x.currentCharacterId,
      isAlive: (x.isAlive && !x.looksDead) || !!x.regainedAbility, drunkShownCharacterId: x.drunkShownCharacterId })),
    day.slayerUsedSeatIds,
  ) ?? '';
  const [target, setTarget] = useState('');
  const [override, setOverride] = useState<boolean | null>(null);
  const [sw, setSw] = useState(true);
  const s = daySeats.find(x => x.seatId === shooter);
  const t = daySeats.find(x => x.seatId === target);
  const preview = s && t ? slayerShot(s, t, day.slayerUsedSeatIds.includes(s.seatId)) : null;
  const canHit = !!preview && (preview.hit || preview.registrationPossible);
  const automatic = view.game.scriptId === 'trouble-brewing';
  const mustHit = automatic && !!preview?.hit;
  const hit = mustHit || (canHit && (override ?? preview?.hit ?? false));
  const swSeatId = hit && target ? swFor(target) : null;
  if (!shooter) return null;
  const shooterSeat = view.seats.find(x => x.id === shooter);
  const shootingCharacterId = [shooterSeat?.abilityCharacterId ?? shooterSeat?.currentCharacterId, shooterSeat?.drunkShownCharacterId]
    .find(id => id && moduleOrNull(id)?.dayShot);
  const shootingCharacter = view.characters.find(c => c.id === shootingCharacterId)?.name ?? 'Day';
  const targetCharacter = characterForSeat(view, target)?.name ?? 'target';
  return (
    <div className="mt-4 border-t border-gold/15 pt-3">
      <p className="font-display text-xs uppercase tracking-[0.2em] text-gold">{shootingCharacter} shot</p>
      <div className="mt-2 grid items-center gap-2 sm:grid-cols-2">
        <p>{nameOf(shooter)} shoots</p>
        <Select aria-label="Target" value={target} onChange={e => { setTarget(e.target.value); setOverride(null); }}>
          <option value="">At whom?</option>
          {view.seats.map(x => <option key={x.id} value={x.id}>{x.displayName}{markOf(x)}</option>)}
        </Select>
      </div>
      {preview && (
        <>
          <p className="mt-2">
            {hit ? `${nameOf(target)} dies.` : 'Nothing happens.'}
            {preview.registrationPossible && ` (The ${targetCharacter} may register as the Demon: your call.)`}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button block={false} disabled={!canHit} variant={hit ? 'primary' : 'ghost'} onClick={() => setOverride(true)}>Hit</Button>
            <Button block={false} disabled={mustHit} variant={hit ? 'ghost' : 'primary'} onClick={() => setOverride(false)}>Miss</Button>
            {swSeatId && (
              <label className="flex min-h-12 items-center gap-2 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-gold" disabled={automatic} checked={automatic || sw} onChange={e => setSw(e.target.checked)} />
                {takeoverLabel(view, swSeatId, target)}
              </label>
            )}
            <Button block={false} variant="ghost"
              onClick={() => {
                onShoot({ shooterSeatId: shooter, targetSeatId: target, hit, scarletWomanTakesOver: swSeatId !== null && (automatic || sw) });
                setTarget(''); setOverride(null);
              }}>
              Record shot
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function OtherDeath({ seats, view, swFor, onDeath }: {
  seats: StView['seats']; view: StView; swFor: (seatId: string) => string | null;
  onDeath: (seatId: string, scarletWomanTakesOver: boolean) => void;
}) {
  const [who, setWho] = useState('');
  const [sw, setSw] = useState(true);
  const swSeatId = who ? swFor(who) : null;
  const automatic = view.game.scriptId === 'trouble-brewing';
  return (
    <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto]">
      <Select aria-label="Mark a death" value={who} onChange={e => setWho(e.target.value)}>
        <option value="">Mark a death (other cause)…</option>
        {seats.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
      </Select>
      <Button block={false} variant="ghost" disabled={!who} onClick={() => { onDeath(who, swSeatId !== null && (automatic || sw)); setWho(''); }}>Mark dead</Button>
      {swSeatId && (
        <label className="flex min-h-12 items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="h-5 w-5 accent-gold" disabled={automatic} checked={automatic || sw} onChange={e => setSw(e.target.checked)} />
          {takeoverLabel(view, swSeatId, who)}
        </label>
      )}
    </div>
  );
}
