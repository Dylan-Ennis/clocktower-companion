'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PromptPicker, type PromptView } from '@/components/phone/PromptPicker';
import { InfoCard, type InfoCardData } from '@/components/phone/InfoCard';
import { RoleCard, type RevealCard } from '@/components/phone/RoleCard';
import { CharacterSheet } from '@/components/phone/CharacterSheet';
import { NotesSheet } from '@/components/phone/NotesSheet';
import { ChatPanel, useChatFeed } from '@/components/chat/ChatPanel';
import { StorytellerThread } from '@/components/chat/StorytellerThread';
import { unreadChannels } from '@/lib/client/chatUnread';
import { SheetHeader } from '@/components/phone/TableSheet';
import { ExileSheet, mayNominate, NominationsSheet, VoteSheet } from '@/components/phone/OnlineDay';
import { TravellerHelp } from '@/components/phone/TravellerHelp';
import { TravellerChoice } from '@/components/phone/TravellerChoice';
import { hasNewTraveller, markTravellersSeen } from '@/lib/client/travellersSeen';
import { SharedScreen } from '@/components/phone/SharedScreen';
import { TableSheet } from '@/components/phone/TableSheet';
import { phaseKind } from '@/components/phone/phase';
import { Sky } from '@/components/sky/Sky';
import { useCountdown } from '@/components/table/useCountdown';
import { Card, ErrorText, Sigil } from '@/components/ui';
import { api, ApiError, storage } from '@/lib/client/api';
import { clockOffset, steadyOffset } from '@/lib/client/countdown';
import { useDoorbell } from '@/lib/client/useDoorbell';
import { useDrawings } from '@/lib/client/useDrawings';
import type { PhoneView as PlayerView } from '@/server/phone';

type PhoneView = { channelKey: string } & PlayerView;

const POLL_MS = 4000;
const VOTE_POLL_MS = 1000;

/** The screen the Traveller pop-up may sit on: the waiting screen, or one Traveller's exile. Null on any other. */
function helpSpot(v: PhoneView): string | null {
  if (v.screen !== 'waiting' || v.table.online?.vote) return null;
  const exile = v.table.online?.exile;
  return exile ? `exile:${exile.travellerSeatNumber}` : 'waiting';
}
const isInfoCard = (c: RevealCard | InfoCardData): c is InfoCardData => c.kind === 'info' || c.kind === 'nothing';

export function PlayerPhone() {
  const { gameId } = useParams<{ gameId: string }>();
  const drawings = useDrawings(gameId);
  const observeDrawing = drawings.observe;
  const [view, setView] = useState<PhoneView | null>(null);
  const [card, setCard] = useState<RevealCard | InfoCardData | null>(null);
  const [prompt, setPrompt] = useState<PromptView | null>(null);
  const openPromptId = useRef<string | null>(null);
  useEffect(() => { openPromptId.current = prompt?.promptId ?? null; }, [prompt]);
  const [notSeated, setNotSeated] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [returningFromCard, setReturningFromCard] = useState(false);
  // The table or the notes, opened from the waiting screen. Anything private arriving closes it.
  const [sheet, setSheet] = useState<'table' | 'notes' | 'characters' | 'nominations' | 'chat' | 'storyteller' | 'traveller-ability' | null>(null);
  // Bumped on every answer (each poll or doorbell), so an open chat fetches straight away.
  const [pulse, setPulse] = useState(0);
  // The gap to the server's clock, measured as each answer arrives (for the day timer).
  const [offsetMs, setOffsetMs] = useState<number | null>(null);

  // Night or day behind every screen (cards and prompts too); public, so the same on every phone.
  // Before the game (lobby) and after it, night. Not known until the first answer arrives.
  const phase = view && 'phase' in view ? view.phase : null;
  const sky = <Sky kind={view ? (phaseKind(phase) ?? 'night') : null} />;
  useEffect(() => {
    const kind = phaseKind(phase);
    if (kind) document.body.dataset.phase = kind;
    else delete document.body.dataset.phase;
    return () => { delete document.body.dataset.phase; };
  }, [phase]);

  // The Traveller pop-up, by the screen it was opened on (see `helpSpot`). It closes for good when
  // the phone has something else to show, so it can never cover a vote.
  const [helpOn, setHelpOn] = useState<string | null>(null);
  // Why the last thing they tried by day was refused. Unlike `error`, the next check for news doesn't clear it.
  const [refusal, setRefusal] = useState('');
  useEffect(() => {
    if (!refusal) return;
    const id = window.setTimeout(() => setRefusal(''), 10_000);
    return () => window.clearTimeout(id);
  }, [refusal]);

  // Only the newest /me answer counts: an older poll landing late is dropped.
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const v = await api<PhoneView>(`/api/games/${gameId}/me`);
      if (mine !== latest.current) return;
      setView(v);
      setReturningFromCard(false);
      observeDrawing('phase' in v ? v.phase : null, 'table' in v ? v.table.seats : null, v.screen === 'ended');
      setPulse(p => p + 1);
      // The newest answer decides. This page keeps its state while the phone visits another page
      // (to join, say), so "not seated" must not outlive the answer that said so.
      setNotSeated(false);
      if ('table' in v) {
        const measured = clockOffset(v.table.now, Date.now());
        setOffsetMs(inUse => steadyOffset(inUse, measured));
      }
      setHelpOn(on => (on === helpSpot(v) ? on : null));
      if (v.screen !== 'waiting') setSheet(open => open === 'storyteller' && 'storyteller' in v ? open : null);
      const displayedId = openPromptId.current;
      if (v.screen === 'waiting' || v.screen === 'ended' || v.screen === 'lobby') setPrompt(null);
      else if (displayedId) {
        const current = await api<{ prompt: PromptView | null }>(`/api/games/${gameId}/prompt`).catch(() => null);
        if (mine !== latest.current) return;
        if (current) setPrompt(p => {
          if (p?.promptId !== displayedId) return p;
          const updated = current.prompt;
          // Cover a replacement question until the player taps. Keep their picks on a header change.
          if (updated?.promptId !== displayedId) return null;
          const rosterChanged = p.players.length !== updated.players.length
            || p.players.some((player, index) => player.seatId !== updated.players[index]?.seatId);
          return p.header !== updated.header || rosterChanged ? updated : p;
        });
      }
      setError('');
    } catch (err) {
      if (mine !== latest.current) return;
      setReturningFromCard(false);
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
        setNotSeated(true);
        setHelpOn(null);
      }
      else setError(err instanceof ApiError ? err.message : 'Connection trouble…');
    }
  }, [gameId, observeDrawing]);

  const watchingHands = view?.screen === 'waiting' && view.table.online?.vote?.raisedSeatNumbers !== undefined;
  useEffect(() => {
    // A raised hand can change within a single turn. Keep the fallback quick while voting,
    // and let a slow request finish before starting another poll.
    let stopped = false;
    const poll = async () => {
      await refresh();
      if (!stopped) id = window.setTimeout(poll, watchingHands ? VOTE_POLL_MS : POLL_MS);
    };
    let id = window.setTimeout(poll, 0);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refresh);
    return () => {
      stopped = true;
      window.clearTimeout(id);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh, watchingHands]);

  useDoorbell(view?.channelKey, refresh);

  const table = view && 'table' in view ? view.table : null;
  const timer = useCountdown(table?.timer?.endsAt, offsetMs ?? 0);

  // Online games: the chat is followed all game, so a new private message can light up the
  // Chat button even while the chat is closed. What this phone has read is kept on the phone.
  const onlineGame = table?.playMode === 'online' && table.status === 'in_progress';
  const chat = useChatFeed(onlineGame ? `/api/games/${gameId}/chat` : null, pulse);
  const seenKey = `cc_chat_seen_${gameId}`;
  const [seen, setSeen] = useState<Record<string, string>>(() => storage.get<Record<string, string>>(seenKey) ?? {});
  const markSeen = useCallback((channel: string, lastId: string) => {
    setSeen(s => {
      if (s[channel] === lastId) return s;
      const next = { ...s, [channel]: lastId };
      storage.set(seenKey, next);
      return next;
    });
  }, [seenKey]);
  const mySeatNumber = view && 'seatNumber' in view ? view.seatNumber : null;
  const storyteller = view && 'storyteller' in view ? view.storyteller : null;
  const storytellerSeenKey = `cc_st_seen_${gameId}_${mySeatNumber}`;
  const [readStorytellerId, setReadStorytellerId] = useState<string | null>(null);
  const markStorytellerRead = useCallback((id: string) => {
    storage.set(storytellerSeenKey, id);
    setReadStorytellerId(id);
  }, [storytellerSeenKey]);
  const storytellerAlert = Boolean(storyteller?.latestMessageId
    && storyteller.latestMessageId !== (readStorytellerId ?? storage.get<string>(storytellerSeenKey)));
  const unread = useMemo(() => unreadChannels(chat.messages, seen, mySeatNumber), [chat.messages, seen, mySeatNumber]);
  const newPrivate = [...unread].some(c => c !== 'town');

  async function reveal() {
    setBusy(true);
    try {
      const r = await api<{ card: RevealCard | InfoCardData | null }>(`/api/games/${gameId}/reveal`, { method: 'POST' });
      setCard(r.card);
      if (!r.card) await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reveal. Try again.');
    } finally {
      setBusy(false);
    }
  }

  // The prompt waits behind the same "Tap to reveal" card as everything else.
  async function showPrompt() {
    setBusy(true);
    try {
      const r = await api<{ prompt: PromptView | null }>(`/api/games/${gameId}/prompt`);
      setPrompt(r.prompt);
      // A swap may have replaced the old question with a role card since the last poll.
      if (!r.prompt) await reveal();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not open. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(targetSeatIds: string[], characterId: string | null) {
    if (!prompt) return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/games/${gameId}/prompt`, { method: 'POST', body: {
        promptId: prompt.promptId, targetSeatIds, displayedHeader: prompt.header, ...(characterId === null ? {} : { characterId }),
      } });
      setPrompt(null);
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PROMPT_CLOSED') {
        setPrompt(null);
        await refresh();
      } else if (err instanceof ApiError && err.code === 'PROMPT_CHANGED') {
        await refresh();
        setError(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : 'Could not send. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  // Online games: nominate and vote from the phone.
  async function dayAction(path: 'nominate' | 'vote' | 'vote/hand' | 'exile' | 'traveller-ability', body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    setRefusal('');
    try {
      await api(`/api/games/${gameId}/${path}`, { method: 'POST', body });
      if (path !== 'vote' && path !== 'vote/hand') setSheet(null);
      await refresh();
    } catch (err) {
      setRefusal(err instanceof ApiError ? err.message : 'Could not send. Try again.');
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  // Forget the card completely once it has been shown.
  const done = useCallback(() => {
    setReturningFromCard(true);
    setCard(null);
    refresh();
  }, [refresh]);

  // Each screen below sits on the same sky.
  const screen = (() => {
    if (notSeated) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <Sigil size={90} />
          <Card className="mt-6 w-full">
            <p className="text-lg">This phone isn&apos;t seated in that game.</p>
            <Link href="/join" className="mt-4 inline-block font-display text-gold underline-offset-4 hover:underline">Join a game</Link>
          </Card>
        </div>
      );
    }

    if (card) return isInfoCard(card) ? <InfoCard card={card} onDone={done} /> : <RoleCard card={card} onDone={done} />;
    if (prompt) {
      return (
        <>
          <PromptPicker key={prompt.promptId} prompt={prompt} onSubmit={submit} busy={busy} />
          <div className="fixed inset-x-4 bottom-28 mx-auto max-w-md"><ErrorText>{error}</ErrorText></div>
        </>
      );
    }
    if (!view) return <div className="flex flex-1 items-center justify-center"><Sigil size={110} /></div>;

    if (view.screen === 'lobby') {
      return (
        <div className="rise flex flex-1 flex-col items-center justify-between pb-[6dvh] text-center">
          <p className="font-display text-sm uppercase tracking-[0.25em] text-mist">{view.displayName}</p>
          <div className="mb-[5dvh] flex flex-col items-center">
            <Sigil size={130} />
            <h1 className="mt-6 text-2xl">You&apos;re in the circle</h1>
            <p className="mt-2 text-mist">Seat {view.seatNumber} · waiting for the Storyteller to begin.</p>
            <p className="mt-6 max-w-xs text-sm text-mist">Keep this page open. Your role appears here when the game starts.</p>
            <ErrorText>{error}</ErrorText>
          </div>
          {/* Nothing at the bottom: an empty block of the same height keeps the logo where the other screens have it. */}
          <div className="min-h-16" aria-hidden />
        </div>
      );
    }

    if (view.screen === 'ended') {
      const good = view.winningTeam === 'good';
      return (
        <div className="rise flex flex-1 flex-col items-center justify-between pb-[6dvh] text-center">
          <p className="font-display text-sm uppercase tracking-[0.25em] text-mist">{view.displayName}</p>
          <div className="mb-[5dvh] flex flex-col items-center">
            <Sigil size={130} />
            <h1 className="mt-6 text-2xl">Game over</h1>
            {drawings.warning && <p role="alert" className="text-blood-bright">Drawing storage is unavailable. Local cleanup could not be confirmed.</p>}
            <p className={`mt-3 font-display text-3xl tracking-wider ${good ? 'text-azure' : 'text-blood-bright'}`}>
              {good ? 'Good wins' : 'Evil wins'}
            </p>
          </div>
          <div className="flex w-full flex-col items-center gap-2">
            {view.nextRoomCode ? (
              <Link href={`/join?code=${view.nextRoomCode}`}
                className="inline-flex min-h-16 w-full items-center justify-center rounded-xl border border-gold/60 bg-gradient-to-b from-blood-bright to-blood font-display text-lg tracking-wider text-parchment">
                Join the next game
              </Link>
            ) : (
              <p className="text-sm text-mist">If the Storyteller starts another game, you can join it from here.</p>
            )}
            <Link href="/" className="inline-flex min-h-12 items-center px-3 text-mist underline-offset-4 hover:underline">Home</Link>
          </div>
        </div>
      );
    }

    const waiting = view.screen === 'waiting';
    const online = view.table.online;
    const travellers = view.table.seats.filter(s => s.travellerRole).map(s => s.seatNumber);
    const openHelp = () => {
      markTravellersSeen(gameId, travellers);
      setHelpOn(helpSpot(view));
    };
    // A vote going round takes over every waiting phone: it is public, and someone may be up.
    if (waiting && online?.vote) {
      const { nominationId } = online.vote;
      return (
        <>
          <VoteSheet table={view.table} vote={online.vote} mySeatNumber={view.seatNumber} offsetMs={offsetMs ?? 0} busy={busy}
            masterSeatNumber={view.masterSeatNumber} onVote={yes => dayAction('vote', { nominationId, yes })}
            onHand={raised => dayAction('vote/hand', { nominationId, raised })} />
          <ErrorText>{refusal || error}</ErrorText>
        </>
      );
    }
    // An exile does the same, for the dead too.
    if (waiting && online?.exile) {
      return (
        <>
          <ExileSheet table={view.table} exile={online.exile} mySeatNumber={view.seatNumber} busy={busy}
            onAnswer={supported => dayAction('exile', { action: 'answer', supported })} onHelp={openHelp} />
          <ErrorText>{refusal || error}</ErrorText>
        </>
      );
    }
    if (waiting && view.travellerAction && sheet === 'traveller-ability') {
      return (
        <>
          <TravellerChoice key={view.phase + ':' + view.travellerAction.kind} choice={view.travellerAction} phase={view.phase} busy={busy}
            back={() => setSheet(null)} send={action => dayAction('traveller-ability', action)} />
          <ErrorText>{refusal || error}</ErrorText>
        </>
      );
    }
    if (storyteller && sheet === 'storyteller') {
      return (
        <div className="flex flex-1 flex-col items-center gap-4 pb-[3dvh]">
          <SheetHeader phase={view.phase} title="Storyteller" timer={timer} />
          <StorytellerThread path={`/api/games/${gameId}/storyteller`} onRead={markStorytellerRead} />
          <button type="button" className="min-h-11 px-4 text-mist underline-offset-4 hover:underline" onClick={() => setSheet(null)}>Back</button>
        </div>
      );
    }
    if (waiting && online && sheet === 'nominations') {
      return (
        <>
          <NominationsSheet table={view.table} online={online} mySeatNumber={view.seatNumber}
            canNominate={mayNominate(view.table, view.seatNumber, view.life.dead)} busy={busy}
            onNominate={n => dayAction('nominate', { nomineeSeatNumber: n })}
            onCallExile={n => dayAction('exile', { action: 'call', travellerSeatNumber: n })} onBack={() => setSheet(null)} />
          <ErrorText>{refusal || error}</ErrorText>
        </>
      );
    }
    if (waiting && online && sheet === 'chat') {
      const isDay = !!view.phase?.startsWith('D');
      return (
        <div className="flex h-[94dvh] flex-1 flex-col items-center gap-2 pb-[3dvh]">
          <SheetHeader phase={view.phase} title="Chat" timer={timer} />
          <ChatPanel endpoint={`/api/games/${gameId}/chat`} feed={chat} unread={unread} onSeen={markSeen}
            seats={view.table.seats} mySeatNumber={view.seatNumber}
            canWrite={isDay} closedNote="The town sleeps. The chat opens again at dawn." />
          <button type="button" className="min-h-11 px-4 text-mist underline-offset-4 hover:underline" onClick={() => setSheet(null)}>Back</button>
        </div>
      );
    }
    if (waiting && sheet === 'table') {
      return <TableSheet key={`${gameId}:${view.seatNumber}`} gameId={gameId} mySeatNumber={view.seatNumber}
        table={view.table} timer={timer} onBack={() => setSheet(null)} book={drawings.book}
        onHelp={travellers.length > 0 ? openHelp : undefined}
        onChange={drawings.change} warning={drawings.warning} />;
    }
    if (waiting && sheet === 'characters') {
      return <CharacterSheet phase={view.phase} scriptId={view.table.scriptId} customRoleIds={view.table.customRoleIds} onBack={() => setSheet(null)} />;
    }
    if (waiting && sheet === 'notes') {
      return <NotesSheet gameId={gameId} table={view.table} mySeatNumber={view.seatNumber} onBack={() => setSheet(null)} />;
    }
    return (
      <>
        <SharedScreen
          phase={view.phase}
          life={view.life}
          name={view.displayName}
          timer={timer}
          onReveal={view.screen === 'reveal_ready' ? reveal : view.screen === 'prompt_ready' ? showPrompt : undefined}
          onTable={waiting ? () => setSheet('table') : undefined}
          onNotes={waiting ? () => setSheet('notes') : undefined}
          onCharacters={waiting ? () => setSheet('characters') : undefined}
          onNominations={waiting && online && view.phase?.startsWith('D') ? () => setSheet('nominations') : undefined}
          onTravellers={waiting && travellers.length > 0 ? openHelp : undefined}
          onTravellerAction={waiting && view.travellerAction ? () => setSheet('traveller-ability') : undefined}
          travellersAlert={hasNewTraveller(gameId, travellers)}
          onChat={waiting && online ? () => setSheet('chat') : undefined}
          chatAlert={newPrivate}
          onStoryteller={storyteller ? () => setSheet('storyteller') : undefined}
          storytellerAlert={storytellerAlert}
          busy={busy || returningFromCard}
        />
        <ErrorText>{refusal || error}</ErrorText>
      </>
    );
  })();
  const helpSeats = helpOn && view?.screen === 'waiting' ? view.table.seats : null;
  return (
    <>
      {sky}
      {screen}
      {helpSeats?.some(s => s.travellerRole) && <TravellerHelp seats={helpSeats} onClose={() => setHelpOn(null)} />}
    </>
  );
}
