'use client';

import { useState } from 'react';
import { Button, Card, Select } from '@/components/ui';
import { api } from '@/lib/client/api';
import type { TravellerAction } from '@/server/travellerAbilities';
import type { StSeat, StView } from '@/server/stView';

type Submit = (action: TravellerAction) => void;

export function TravellerAbilitiesPanel({ view, act }: {
  view: StView; act: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const phase = view.game.currentPhase;
  if (!phase) return null;
  const night = phase.startsWith('N');
  const allowed = night
    ? ['apprentice', 'bureaucrat', 'thief', 'barista', ...(phase === 'N1' ? [] : ['harlot', 'bonecollector'])]
    : ['gunslinger', 'beggar', 'matron', 'judge', 'deviant'];
  const seats = view.seats.filter(s => s.isAlive && allowed.includes(s.travellerType ?? ''));
  const truthful = view.seats.filter(s => s.baristaTruth);
  if (!seats.length && !truthful.length) return null;
  const submit: Submit = body => { void act(() => api('/api/games/' + view.game.id + '/st/traveller-ability', { method: 'POST', body })); };
  return (
    <Card>
      <h2 className="text-lg">Traveller abilities</h2>
      {truthful.length > 0 && <p className="mt-2 text-gold">Give true information until dusk to {truthful.map(s => s.displayName).join(', ')}.</p>}
      <div className="mt-3 divide-y divide-gold/20">
        {seats.map(seat => <TravellerControl key={phase + ':' + seat.id} seat={seat} view={view} submit={submit} />)}
      </div>
    </Card>
  );
}

function TravellerControl({ seat, view, submit }: { seat: StSeat; view: StView; submit: Submit }) {
  const phase = view.game.currentPhase;
  const kind = seat.travellerType;
  const [target, setTarget] = useState('');
  const [pairs, setPairs] = useState<[string, string][]>([['', '']]);
  const [mode, setMode] = useState<'sober' | 'repeat'>('sober');
  const uses = view.travellerUses?.filter(use => use.seatId === seat.id && use.ability === kind) ?? [];
  const thisPhase = uses.find(use => use.phase === phase);
  const currentNomination = view.day?.nominations.find(n => n.phoneVote === 'open') ?? view.day?.nominations.at(-1);
  const firstVote = view.day?.nominations.find(n => n.tallied);
  const eligibleShot = firstVote && view.day?.nominations.filter(n => n.tallied).length === 1 && !view.day?.executionDone;
  const name = (id: string | null) => view.seats.find(s => s.id === id)?.displayName ?? '';
  const setPair = (index: number, member: 0 | 1, id: string) => setPairs(previous => previous.map((pair, i) =>
    i === index ? (member === 0 ? [id, pair[1]] : [pair[0], id]) : pair));
  const selectPlayer = (players: StSeat[], label = 'Choose a player') => (
    <Select aria-label={label} value={target} onChange={e => setTarget(e.target.value)}>
      <option value="">{label}</option>
      {players.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
    </Select>
  );

  let controls;
  switch (kind) {
    case 'apprentice': {
      const team = seat.alignment === 'good' ? 'townsfolk' : 'minion';
      controls = seat.abilityCharacterId ? <p>Borrowed ability · {view.characters.find(c => c.id === seat.abilityCharacterId)?.name}</p>
        : thisPhase ? <p>Ability recorded for this night.</p>
        : <>
            <Select aria-label="Choose an ability" value={target} onChange={e => setTarget(e.target.value)}>
              <option value="">Choose an ability</option>
              {view.characters.filter(c => c.team === team).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <Button block={false} disabled={!target} onClick={() => submit({ kind, seatId: seat.id, characterId: target })}>Grant ability</Button>
          </>;
      break;
    }
    case 'matron':
      controls = thisPhase ? <p>Today’s swaps are saved.</p> : <>
        {pairs.map((pair, i) => (
          <div key={i} className="grid grid-cols-2 gap-2">
            {([0, 1] as const).map(side => (
              <Select key={side} aria-label={'Swap ' + (i + 1) + ', player ' + (side + 1)} value={pair[side]} onChange={e => setPair(i, side, e.target.value)}>
                <option value="">Choose player</option>
                {view.seats.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
              </Select>
            ))}
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {pairs.length < 3 && <Button block={false} variant="ghost" onClick={() => setPairs([...pairs, ['', '']])}>Add pair</Button>}
          {pairs.length > 1 && <Button block={false} variant="ghost" onClick={() => setPairs(pairs.slice(0, -1))}>Remove last pair</Button>}
          <Button block={false} disabled={pairs.some(([a, b]) => !a || !b || a === b)}
            onClick={() => submit({ kind, seatId: seat.id, pairs })}>Swap seats</Button>
        </div>
        <p className="text-sm text-mist">Private conversations are between neighbors while the Matron has their ability.</p>
      </>;
      break;
    case 'judge':
      controls = uses.length ? <p>The Judge has used their ability.</p>
        : currentNomination?.nominatorSeatId && currentNomination.nominatorSeatId !== seat.id && !currentNomination.executed && !currentNomination.judgment
          ? <div className="flex flex-wrap gap-2">
              <Button block={false} onClick={() => submit({ kind, seatId: seat.id, nominationId: currentNomination.id, passes: true })}>Force execution</Button>
              <Button block={false} variant="ghost" onClick={() => submit({ kind, seatId: seat.id, nominationId: currentNomination.id, passes: false })}>Pardon nominee</Button>
            </div> : <p>Available during another player’s nomination.</p>;
      break;
    case 'deviant':
      controls = <Button block={false} variant={thisPhase ? 'ghost' : 'primary'}
        onClick={() => submit({ kind, seatId: seat.id, funny: !thisPhase })}>{thisPhase ? 'Clear exile protection' : 'Mark funny today'}</Button>;
      break;
    case 'harlot':
      controls = thisPhase ? (
        thisPhase.detail.resolved ? <p>Tonight’s choice is resolved.</p>
          : thisPhase.detail.accepts === undefined ? <>
              <p>Waiting for {name(thisPhase.targetSeatId)} to answer.</p>
              {view.game.playMode === 'in_person' && <div className="flex gap-2">
                <Button block={false} onClick={() => submit({ kind: 'harlot_consent', seatId: seat.id, accepts: true })}>Record consent</Button>
                <Button block={false} variant="ghost" onClick={() => submit({ kind: 'harlot_consent', seatId: seat.id, accepts: false })}>Record refusal</Button>
              </div>}
            </>
          : <div className="flex flex-wrap gap-2">
              <Button block={false} onClick={() => submit({ kind: 'harlot_resolve', seatId: seat.id, dies: false })}>
                {thisPhase.detail.accepts ? 'Reveal character' : 'Close choice'}
              </Button>
              {thisPhase.detail.accepts && <Button block={false} variant="ghost"
                onClick={() => submit({ kind: 'harlot_resolve', seatId: seat.id, dies: true })}>Reveal character and resolve deaths</Button>}
            </div>
      ) : <>
        {selectPlayer(view.seats.filter(s => s.isAlive && !s.looksDead))}
        <Button block={false} disabled={!target} onClick={() => submit({ kind, seatId: seat.id, targetSeatId: target })}>Ask for consent</Button>
      </>;
      break;
    case 'barista':
      controls = thisPhase ? <p>Tonight’s effect is saved.</p> : <>
        {selectPlayer(view.seats)}
        <Select aria-label="Barista effect" value={mode} onChange={e => setMode(e.target.value === 'repeat' ? 'repeat' : 'sober')}>
          <option value="sober">Sober, healthy and truthful</option>
          <option value="repeat">Ability works twice</option>
        </Select>
        <Button block={false} disabled={!target} onClick={() => submit({ kind, seatId: seat.id, mode, targetSeatId: target })}>Apply effect</Button>
      </>;
      break;
    case 'beggar':
      controls = view.game.playMode === 'online'
        ? <p>Dead players can give the Beggar an unused token from their phones.</p>
        : <>
            {selectPlayer(view.seats.filter(s => (!s.isAlive || s.looksDead) && !s.ghostVoteUsed), 'Choose a donor')}
            <Button block={false} disabled={!target} onClick={() => submit({ kind, seatId: seat.id, targetSeatId: target })}>Record their donation</Button>
          </>;
      break;
    case 'gunslinger':
      controls = thisPhase ? <p>Today’s shot is recorded.</p> : !eligibleShot ? <p>Available immediately after the first vote.</p>
        : <>
            {selectPlayer(view.seats.filter(s => firstVote.yesSeatIds?.includes(s.id) ?? true), 'Choose a yes voter')}
            <Button block={false} disabled={!target} onClick={() => submit({
              kind, seatId: seat.id, targetSeatId: target, confirmedHand: firstVote.yesSeatIds === null,
            })}>Record shot</Button>
          </>;
      break;
    case 'bonecollector':
    case 'bureaucrat':
    case 'thief':
      controls = (kind === 'bonecollector' ? uses.length > 0 : !!thisPhase) ? <p>Choice saved.</p> : <>
        {selectPlayer(view.seats.filter(s => kind === 'bonecollector' ? !s.isAlive || s.looksDead : s.id !== seat.id))}
        <Button block={false} disabled={!target} onClick={() => submit({ kind, seatId: seat.id, targetSeatId: target })}>Record choice</Button>
      </>;
      break;
    default: return null;
  }
  return (
    <section className="space-y-2 py-3 first:pt-1">
      <h3 className="font-semibold text-gold">{seat.travellerRole} · {seat.displayName}</h3>
      {controls}
    </section>
  );
}
