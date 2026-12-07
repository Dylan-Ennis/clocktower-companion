'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, Card, Input, Label, Sigil, Title } from '@/components/ui';

/** Asks for a room code and opens that game's table screen. */
export function TableCodeForm() {
  const router = useRouter();
  const [code, setCode] = useState('');

  function open(e: FormEvent) {
    e.preventDefault();
    if (code.length === 4) router.push(`/table/${code}`);
  }

  return (
    <div className="rise flex flex-1 flex-col">
      <div className="mb-4 flex justify-center"><Sigil size={72} /></div>
      <Title sub="For a TV or shared screen. Shows who is alive, never a character.">Table screen</Title>
      <Card>
        <form onSubmit={open}>
          <Label htmlFor="code">Room code</Label>
          <Input
            id="code"
            value={code}
            onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))}
            autoCapitalize="characters"
            autoComplete="off"
            inputMode="text"
            placeholder="ABCD"
            className="text-center font-display text-3xl tracking-[0.5em]"
            autoFocus
          />
          <Button type="submit" className="mt-4" disabled={code.length !== 4}>Show the table</Button>
        </form>
      </Card>
    </div>
  );
}
