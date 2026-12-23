'use client';

import { useState } from 'react';
import { Button, Card, Select } from '@/components/ui';
import type { TravellerPhoneAction } from '@/server/travellerAbilityView';
import type { TravellerAction } from '@/server/travellerAbilities';
import { SheetHeader, CHIP } from './TableSheet';

export function TravellerChoice({ choice, phase, busy, send, back }: {
  choice: TravellerPhoneAction; phase: string | null; busy: boolean; send: (action: TravellerAction) => void; back: () => void;
}) {
  const [target, setTarget] = useState('');
  return (
    <div className="flex w-full flex-1 flex-col items-center gap-4">
      <SheetHeader phase={phase} title="Traveller ability" />
      <Card className="w-full space-y-3">
        {choice.kind === 'beggar' ? (
          <>
            <p>Give your ghost vote to the Beggar? They’ll learn your alignment.</p>
            <Button disabled={busy} onClick={() => send(choice)}>Give my vote</Button>
          </>
        ) : choice.kind === 'harlot_consent' ? (
          <>
            <p>Do you agree to show the Harlot your character?</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} block={false} onClick={() => send({ ...choice, accepts: true })}>Accept</Button>
              <Button disabled={busy} block={false} variant="ghost" onClick={() => send({ ...choice, accepts: false })}>Decline</Button>
            </div>
          </>
        ) : (
          <>
            <Select value={target} aria-label="Choose a player" onChange={e => setTarget(e.target.value)}>
              <option value="">Choose a player</option>
              {choice.targets.map(seat => <option key={seat.id} value={seat.id}>{seat.name}</option>)}
            </Select>
            <Button disabled={busy || !target} onClick={() => send({ kind: choice.kind, seatId: choice.seatId, targetSeatId: target })}>Confirm choice</Button>
          </>
        )}
      </Card>
      <button type="button" className={CHIP} onClick={back}>Back</button>
    </div>
  );
}
