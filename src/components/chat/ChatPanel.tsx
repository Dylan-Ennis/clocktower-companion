'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui';
import { api, ApiError } from '@/lib/client/api';

/**
 * Online games: the town square and, on a phone, its private chats. Messages arrive through the
 * server only (never over the doorbell), shown as plain text. `pulse` changes whenever the page
 * hears that something changed, so the chat fetches at once instead of waiting for its own poll.
 */

export interface ChatMessage {
  id: string; conversationId: string | null; senderSeatNumber: number | null; fromStoryteller: boolean;
  kind: 'message' | 'private_notice'; body: string; sentAt: string; phase: string | null;
}
type Conversation = { id: string; memberSeatNumbers: number[] };
type Seat = { seatNumber: number; name: string };

const POLL_MS = 3000;
const MAX = 500;

export function ChatPanel({ endpoint, seats, mySeatNumber, canWrite, closedNote, pulse, compact = false }: {
  /** `/api/games/{id}/chat` for a phone, `/api/games/{id}/st/chat` for the Storyteller. */
  endpoint: string;
  seats: Seat[];
  /** This phone's seat; null for the Storyteller (who has no private chats). */
  mySeatNumber: number | null;
  canWrite: boolean;
  /** Shown instead of the box when writing is closed (at night, for players). */
  closedNote: string;
  pulse?: unknown;
  compact?: boolean;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [open, setOpen] = useState<string | null>(null); // null: the town square
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lastId = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const nameOf = useCallback((n: number | null) => seats.find(s => s.seatNumber === n)?.name ?? `Seat ${n}`, [seats]);

  const load = useCallback(async () => {
    try {
      const after = lastId.current ? `?after=${encodeURIComponent(lastId.current)}` : '';
      const r = await api<{ messages: ChatMessage[]; conversations: Conversation[] }>(`${endpoint}${after}`);
      setConversations(r.conversations);
      if (r.messages.length) {
        lastId.current = r.messages[r.messages.length - 1].id;
        setMessages(m => [...m, ...r.messages.filter(x => !m.some(y => y.id === x.id))]);
      }
    } catch { /* the next poll tries again */ }
  }, [endpoint]);

  useEffect(() => {
    const first = window.setTimeout(load, 0);
    const id = window.setInterval(load, POLL_MS);
    return () => { window.clearTimeout(first); window.clearInterval(id); };
  }, [load]);
  useEffect(() => { const t = window.setTimeout(load, 0); return () => window.clearTimeout(t); }, [pulse, load]);

  const shown = messages.filter(m => m.conversationId === open);
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [shown.length, open]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    setError('');
    try {
      await api(endpoint, { method: 'POST', body: mySeatNumber === null ? { body } : { conversationId: open, body } });
      setText('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function startPrivate(seatNumbers: number[]) {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ conversationId: string }>(`${endpoint}/private`, { method: 'POST', body: { seatNumbers } });
      setPicking(false);
      await load();
      setOpen(r.conversationId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not open the chat.');
    } finally {
      setBusy(false);
    }
  }

  const titleOf = (c: Conversation) => c.memberSeatNumbers.filter(n => n !== mySeatNumber).map(nameOf).join(' & ');

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      {mySeatNumber !== null && (
        <div className="flex gap-2 overflow-x-auto pb-2" role="tablist" aria-label="Chats">
          <Tab on={open === null && !picking} onClick={() => { setOpen(null); setPicking(false); }}>Town square</Tab>
          {conversations.map(c => (
            <Tab key={c.id} on={open === c.id && !picking} onClick={() => { setOpen(c.id); setPicking(false); }}>{titleOf(c)}</Tab>
          ))}
          <Tab on={picking} onClick={() => setPicking(true)}>+ Private</Tab>
        </div>
      )}

      {picking && mySeatNumber !== null ? (
        <PickPeople seats={seats.filter(s => s.seatNumber !== mySeatNumber)} busy={busy} onPick={startPrivate} />
      ) : (
        <>
          {open !== null && <p className="mb-1 text-center text-xs text-mist">Only you and {titleOf(conversations.find(c => c.id === open) ?? { id: '', memberSeatNumbers: [] })} can read this. It is saved, and shared in the stats after the game.</p>}
          <div className={`min-h-0 flex-1 overflow-y-auto rounded-xl border border-gold/20 bg-ink/70 p-3 text-left ${compact ? 'max-h-80' : ''}`} aria-label="Messages" role="log">
            {shown.length === 0 && <p className="text-center text-mist">{open === null ? 'Nothing said yet.' : 'Say something.'}</p>}
            {shown.map(m => m.kind === 'private_notice' ? (
              <p key={m.id} className="my-1 text-center text-sm italic text-mist">{m.body}</p>
            ) : (
              <p key={m.id} className="my-1 break-words">
                <span className={m.fromStoryteller ? 'font-display text-gold' : m.senderSeatNumber === mySeatNumber ? 'text-azure' : 'text-parchment'}>
                  {m.fromStoryteller ? 'Storyteller' : nameOf(m.senderSeatNumber)}
                </span>
                <span className="text-mist">: </span>
                <span className="whitespace-pre-wrap text-parchment/90">{m.body}</span>
              </p>
            ))}
            <div ref={bottom} />
          </div>
          {canWrite ? (
            <form onSubmit={send} className="mt-2 flex gap-2">
              <input value={text} onChange={e => setText(e.target.value)} maxLength={MAX} aria-label="Message"
                placeholder={open === null ? 'Say it to the town…' : 'Say it privately…'}
                className="min-h-12 flex-1 rounded-xl border border-gold/30 bg-ink/80 px-3 text-parchment placeholder:text-mist/70" />
              <Button type="submit" block={false} disabled={busy || !text.trim()}>Send</Button>
            </form>
          ) : (
            <p className="mt-2 text-center text-sm text-mist">{closedNote}</p>
          )}
        </>
      )}
      {error && <p className="mt-1 text-center text-sm text-blood-bright" role="alert">{error}</p>}
    </div>
  );
}

function Tab({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="tab" aria-selected={on} onClick={onClick}
      className={`min-h-10 shrink-0 rounded-full border px-4 text-sm ${on ? 'border-gold bg-gold/20 text-parchment' : 'border-gold/30 bg-ink/70 text-mist'}`}>
      {children}
    </button>
  );
}

function PickPeople({ seats, busy, onPick }: { seats: Seat[]; busy: boolean; onPick: (seatNumbers: number[]) => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  const toggle = (n: number) => setPicked(p => (p.includes(n) ? p.filter(x => x !== n) : p.length < 2 ? [...p, n] : p));
  return (
    <div className="flex flex-1 flex-col">
      <p className="mb-2 text-center text-mist">Talk privately with 1 or 2 players. Everyone will see that you are talking, not what you say.</p>
      <div className="grid grid-cols-2 gap-2">
        {seats.map(s => (
          <button key={s.seatNumber} type="button" aria-pressed={picked.includes(s.seatNumber)} onClick={() => toggle(s.seatNumber)}
            className={`min-h-12 rounded-xl border px-2 ${picked.includes(s.seatNumber) ? 'border-gold bg-gold/20 text-parchment' : 'border-gold/30 bg-ink/70 text-mist'}`}>
            {s.name}
          </button>
        ))}
      </div>
      <Button className="mt-3" disabled={busy || picked.length === 0} onClick={() => onPick(picked)}>
        {picked.length === 0 ? 'Pick 1 or 2 players' : `Talk with ${picked.map(n => seats.find(s => s.seatNumber === n)?.name).join(' & ')}`}
      </Button>
    </div>
  );
}
