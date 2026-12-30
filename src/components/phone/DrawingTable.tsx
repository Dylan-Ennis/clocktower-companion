'use client';
import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { TableCircle, type TableRoleGuess, type TableSeatView } from '@/components/table/TableCircle';
import { keepSeatFractions, type SeatFractions } from '@/components/table/layout';
import type { DrawingBook, Stroke } from '@/lib/client/drawings';
import { useConfirm } from '@/components/ui/Confirm';

const COLORS = ['#efe6d2', '#d4453a', '#60a5fa', '#c9a227'];
const LABELS = ['Parchment', 'Red', 'Blue', 'Gold'];
const B = 'min-h-11 min-w-11 rounded-lg border border-gold/40 bg-ink/85 px-3 disabled:opacity-40 aria-pressed:border-gold aria-pressed:bg-ink aria-pressed:text-gold aria-pressed:ring-1 aria-pressed:ring-gold';

export function DrawingTable({ hidden,toggle,book, phase, seats, onChange, guesses, onSeatPress }: {
  book: DrawingBook; phase: string | null; seats: TableSeatView[]; onChange: (day: string, strokes: Stroke[]) => void;
  hidden:boolean; toggle:()=>void;
  guesses: ReadonlyMap<number, TableRoleGuess>; onSeatPress: (seat: TableSeatView) => void;
}) {
  const [selected, setSelected] = useState('latest');
  const days = Object.keys(book.days).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const day = selected === 'latest' ? (phase?.startsWith('D') ? phase : days.at(-1)) : selected;
  const entry = day ? book.days[day] : undefined;
  const visibleSeats = entry?.archived ? entry.seats : seats;
  const slots = keepSeatFractions(entry?.seats ?? [], visibleSeats, entry?.seatFractions);
  const dayPicker = <label className="rounded-lg bg-ink/85 pl-3 text-parchment">Day <select aria-label="Drawing day" className={B} value={selected} onChange={e => setSelected(e.target.value)}>
      <option value="latest">{phase?.startsWith('D') ? 'Current day' : 'Latest day'}</option>
      {days.map(d => <option key={d} value={d}>Day {d.slice(1)}</option>)}
    </select></label>;
  return <Pad hidden={hidden} toggle={toggle} key={`${day}-${!!entry?.archived}`} strokes={entry?.strokes ?? []} seats={visibleSeats} seatFractions={slots} dayPicker={dayPicker}
      editable={!!entry && !entry.archived && day === phase && !!phase?.startsWith('D')}
      onChange={s => { if (day) onChange(day, s); }}
      guesses={guesses} onSeatPress={onSeatPress} />;
}

type Camera = { x: number; y: number; zoom: number };
const FULL: Camera = { x: 0, y: 0, zoom: 1 };
type Contact = { x: number; y: number };
type InkGesture = { origin:Contact; start:number; moved:boolean; pointer: number; stroke: Stroke; erase: boolean };
type Pinch = { distance: number; center: Contact; ix: number; iy: number; scale: number; camera: Camera };
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

function Pad({ hidden,toggle,strokes, seats, editable, seatFractions, dayPicker, onChange, guesses, onSeatPress }: {
  strokes: Stroke[]; seats: TableSeatView[]; editable: boolean; seatFractions: SeatFractions; dayPicker: ReactNode; onChange: (s: Stroke[]) => void;
  hidden:boolean; toggle:()=>void;
  guesses: ReadonlyMap<number, TableRoleGuess>; onSeatPress: (seat: TableSeatView) => void;
}) {
  const [draw, setDraw] = useState(false), [erase, setErase] = useState(false);
  const [color, setColor] = useState(COLORS[0]), [width, setWidth] = useState(1.5);
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [undo, setUndo] = useState<Stroke[][]>([]), [redo, setRedo] = useState<Stroke[][]>([]);
  const gesture = useRef<InkGesture | null>(null);
  const contacts = useRef(new Map<number, Contact>());
  const pinch = useRef<Pinch | null>(null);
  const navigation = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [camera, setCamera] = useState<Camera>(FULL);
  const currentCamera = useRef<Camera>(FULL);
  const confirm = useConfirm();
  const tap = useRef<{at:number;seat:number;point:Contact}|null>(null);
  const enabled = editable && draw && !hidden;
  // Measure the rendered seat (including its name), so zoom, scroll and
  // non-uniform Traveller spacing use exactly the same hit targets.
  function seatTap(e:PointerEvent<SVGRectElement>,g:InkGesture) {
    const last=tap.current;
    tap.current=null;
    if (g.moved || e.timeStamp-g.start>350 || Math.hypot(e.clientX-g.origin.x,e.clientY-g.origin.y)>8) return false;
    const hits=Array.from(e.currentTarget.ownerSVGElement!.querySelectorAll<SVGGElement>('g[data-seat]'))
      .map(node=>({number:Number(node.dataset.seat),bounds:node.getBoundingClientRect()}))
      .filter(({bounds:b})=>e.clientX>=b.left-3 && e.clientX<=b.right+3 && e.clientY>=b.top-3 && e.clientY<=b.bottom+3);
    if (hits.length!==1) return false;
    const seat=seats.find(s=>s.seatNumber===hits[0].number);
    if (!seat) return false;
    if (last && last.seat===seat.seatNumber && e.timeStamp-last.at<=400 &&
      Math.hypot(e.clientX-last.point.x,e.clientY-last.point.y)<22) onSeatPress(seat);
    else tap.current={seat:seat.seatNumber,at:e.timeStamp,point:g.origin};
    return true;
  }
  function commit(next: Stroke[]) { if (editable) { setUndo([...undo, strokes].slice(-30)); setRedo([]); onChange(next); } }
  function updateCamera(next: Camera) {
    const zoom = clamp(next.zoom, 1, 5);
    const value = { zoom, x: clamp(next.x, 0, 222 - 222 / zoom), y: clamp(next.y, 0, 380 - 380 / zoom) };
    currentCamera.current = value; setCamera(value);
  }
  function world(target: SVGRectElement, x: number, y: number) {
    const matrix = target.ownerSVGElement?.getScreenCTM();
    return matrix ? new DOMPoint(x, y).matrixTransform(matrix.inverse()) : new DOMPoint(x, y);
  }
  function point(e: PointerEvent<SVGRectElement>): [number, number] {
    const p = world(e.currentTarget, e.clientX, e.clientY);
    return [Math.round(clamp(p.x, 0, 222) * 10) / 10, Math.round(clamp(p.y, 0, 380) * 10) / 10];
  }
  function pair() {
    const [a, b] = contacts.current.values();
    if (!a || !b) return null;
    return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  function startPinch(target: SVGRectElement) {
    const p = pair();
    if (!p) return;
    const w = world(target, p.center.x, p.center.y);
    const matrix = target.ownerSVGElement?.getScreenCTM();
    pinch.current = { ...p, ix: w.x, iy: w.y, scale: Math.hypot(matrix?.a ?? 1, matrix?.b ?? 0), camera: currentCamera.current };
  }
  function cancelInk() { gesture.current = null; setDraft(null); }
  function resetGesture() {
    cancelInk(); contacts.current.clear(); navigation.current = false; pinch.current = null;
  }
  function down(e: PointerEvent<SVGRectElement>) {
    if (!enabled || e.button !== 0 || contacts.current.has(e.pointerId)) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic events or interrupted capture */ }
    contacts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (contacts.current.size >= 2) {
      tap.current=null; cancelInk(); navigation.current = true; startPinch(e.currentTarget); return;
    }
    if (navigation.current) return;
    const stroke = { color, width, points: [point(e)] };
    gesture.current = { origin:{x:e.clientX,y:e.clientY},start:e.timeStamp,moved:false,pointer: e.pointerId, stroke, erase };
    if (!erase) setDraft(stroke);
  }
  function move(e: PointerEvent<SVGRectElement>) {
    if (!contacts.current.has(e.pointerId)) return;
    e.preventDefault();
    contacts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (navigation.current) {
      const p = pair(), start = pinch.current;
      if (p && start) {
        const zoom = clamp(start.camera.zoom * p.distance / start.distance, 1, 5);
        const ratio = start.camera.zoom / zoom;
        const dx = (p.center.x - start.center.x) / start.scale;
        const dy = (p.center.y - start.center.y) / start.scale;
        updateCamera({ zoom, x: start.ix - (start.ix - start.camera.x + dx) * ratio, y: start.iy - (start.iy - start.camera.y + dy) * ratio });
      }
      return;
    }
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId || g.erase) return;
    if (Math.hypot(e.clientX-g.origin.x,e.clientY-g.origin.y)>8) g.moved=true;
    const p = point(e), last = g.stroke.points[g.stroke.points.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.5 || g.stroke.points.length >= 10000) return;
    g.stroke = { ...g.stroke, points: [...g.stroke.points, p] }; setDraft(g.stroke);
  }
  function eraseAt(p: [number, number]) {
    const hit = (s: Stroke) => s.points.some((a, i) => {
      const b = s.points[i + 1] ?? a, dx = b[0] - a[0], dy = b[1] - a[1];
      const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < 5 / currentCamera.current.zoom + s.width;
    });
    let index = -1;
    strokes.forEach((s, i) => { if (hit(s)) index = i; });
    if (index >= 0) commit(strokes.filter((_, i) => i !== index));
  }
  function finish(e: PointerEvent<SVGRectElement>, cancel = false) {
    if (!contacts.current.has(e.pointerId)) return;
    const g = gesture.current;
    contacts.current.delete(e.pointerId);
    if (!navigation.current && g?.pointer === e.pointerId) {
      cancelInk();
      if (!cancel) {
        if (g.erase) eraseAt(point(e));
        else if (!seatTap(e,g)) commit([...strokes, g.stroke]);
      }
    }
    if (contacts.current.size === 0) resetGesture();
    else if (navigation.current && contacts.current.size >= 2) startPinch(e.currentTarget);
    else pinch.current = null;
  }
  return <div className={`drawing-layout${expanded ? " drawing-expanded" : ""}`}>
    <div className="drawing-controls flex flex-wrap items-center justify-center gap-2">
    <button className={B} aria-pressed={hidden} onClick={()=>{tap.current=null;resetGesture();updateCamera(FULL);toggle();}}>
      {hidden?'Show private notes':'Hide ink & guesses'}
    </button>
    {!hidden && <>{dayPicker}
    <button className={`${B} drawing-expand-toggle`} aria-pressed={expanded} onClick={() => { resetGesture(); setExpanded(!expanded); }}>{expanded ? 'Fit drawing' : 'Expand drawing'}</button>
    <button className={B} disabled={!editable} aria-pressed={draw} onClick={() => { resetGesture(); tap.current=null;setDraw(!draw); }}>Draw</button>
    {camera.zoom > 1 && <button className={B} onClick={() => updateCamera(FULL)}>Reset view</button>}
    {enabled && <div className="flex flex-wrap justify-center gap-2" aria-label="Drawing tools">
      {COLORS.map((c, i) => <button key={c} className={B} style={{ color: c }} title={`${LABELS[i]} pen`} aria-label={`${LABELS[i]} pen`} aria-pressed={!erase && color === c} onClick={() => { setColor(c); setErase(false); }}><span aria-hidden className="inline-block h-4 w-4 rounded-full" style={{ backgroundColor: c }} /><span className="sr-only">{LABELS[i]}</span></button>)}
      <button className={B} aria-pressed={width === 3} onClick={() => setWidth(width === 3 ? 1.5 : 3)}>{width === 3 ? 'Thick' : 'Thin'}</button>
      <button className={B} aria-pressed={erase} onClick={() => setErase(!erase)}>Eraser</button>
      <button className={B} disabled={!undo.length} onClick={() => { setRedo([...redo, strokes]); onChange(undo[undo.length - 1]); setUndo(undo.slice(0, -1)); }}>Undo</button>
      <button className={B} disabled={!redo.length} onClick={() => { setUndo([...undo, strokes]); onChange(redo[redo.length - 1]); setRedo(redo.slice(0, -1)); }}>Redo</button>
      <button className={B} disabled={!strokes.length} onClick={async () => { if (await confirm('Clear this day’s drawing?', 'Clear')) commit([]); }}>Clear</button>
    </div>}
    {enabled && <select aria-label="Guess a role" className={B+' max-w-full'} value="" onChange={e=>{
      const s=seats.find(s=>s.seatNumber===Number(e.target.value));
      if (s) onSeatPress(s);
    }}>
      <option value="">Guess a role…</option>
      {seats.map(s=><option key={s.seatNumber} value={s.seatNumber}>{s.seatNumber} · {s.name}</option>)}
    </select>}
    <span className="text-center text-sm rounded-full bg-ink/85 px-3 py-1 text-parchment" title="Drawings stay on this device">{enabled ? 'Double-tap a seat to guess · Two fingers to zoom or pan' : 'Private notes · Tap a seat to guess'}</span></>}
    </div>
    <TableCircle seats={seats} shape="tall" pill className="drawing-board w-full"
      seatFractions={seatFractions} viewBox={`${camera.x} ${camera.y} ${222 / camera.zoom} ${380 / camera.zoom}`}
      drawingActive={enabled} guesses={hidden ? undefined : guesses} onSeatPress={hidden || enabled ? undefined : onSeatPress} drawing={hidden ? null : <>
      {[...strokes, ...(draft ? [draft] : [])].map((s, i) => <path data-drawing-stroke key={i} d={s.points.map((p, j) => `${j ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ') + (s.points.length === 1 ? ' l0.01 0' : '')} fill="none" stroke={s.color} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />)}
      <rect data-drawing-surface width="222" height="380" fill="transparent" pointerEvents={enabled ? 'all' : 'none'} style={{ touchAction: enabled ? 'none' : 'auto' }} onPointerDown={down} onPointerMove={move} onPointerUp={e => finish(e)} onPointerCancel={e => finish(e, true)} onLostPointerCapture={e => finish(e, true)} />
    </>} />
  </div>;
}
