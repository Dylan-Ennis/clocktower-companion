'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, ErrorText } from '@/components/ui';
import { api, ApiError } from '@/lib/client/api';
import type { StorytellerMessage } from '@/server/storytellerRulings';

export function StorytellerThread({ path, seatId, onRead }: {
  path: string; seatId?: string; onRead?: (latestMessageId: string) => void;
}) {
  const [messages, setMessages] = useState<StorytellerMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const list = useRef<HTMLOListElement>(null);
  const url = seatId ? `${path}?seatId=${encodeURIComponent(seatId)}` : path;
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await api<{ messages: StorytellerMessage[] }>(url);
        if (!active) return;
        setMessages(result.messages);
      } catch (err) {
        if (active) setError(err instanceof ApiError ? err.message : 'Could not load the conversation.');
      }
    }
    void load();
    const timer = window.setInterval(load, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [url, refresh]);
  const lastMessage = messages.at(-1)?.id;
  const latestIncoming = messages.findLast(message => message.fromStoryteller === !seatId)?.id;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [lastMessage]);
  useEffect(() => {
    if (latestIncoming) onRead?.(latestIncoming);
  }, [latestIncoming, onRead]);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (busy || !body) return;
    setBusy(true);
    setError('');
    try {
      await api(path, { method: 'POST', body: { body, ...(seatId ? { seatId } : {}) } });
      setDraft('');
      setRefresh(n => n + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send the message.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid w-full gap-3">
      <ol ref={list} aria-label="Private Storyteller messages" className="grid max-h-[42dvh] gap-2 overflow-auto text-left">
        {messages.map(message => (
          <li key={message.id} className="rounded-lg border border-gold/20 bg-ink/70 p-3">
            <p className="text-xs text-mist">
              {message.fromStoryteller ? 'Storyteller' : seatId ? 'Player' : 'You'} · {message.phase.startsWith('N') ? 'Night' : 'Day'} {message.phase.slice(1)}
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words">{message.body}</p>
          </li>
        ))}
      </ol>
      {messages.length === 0 && <p className="text-sm text-mist">No messages yet.</p>}
      <form className="grid gap-2" onSubmit={send}>
        <textarea value={draft} onChange={event => setDraft(event.target.value)} aria-label="Private message"
          maxLength={500} rows={2} className="w-full rounded-lg border border-gold/30 bg-ink/70 p-3" />
        <Button type="submit" block={false} disabled={busy || !draft.trim()}>Send private message</Button>
      </form>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
