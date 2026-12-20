'use client';
import { useRef, useState, type PointerEvent } from 'react';
import { TableCircle, type TableRoleGuess, type TableSeatView } from '@/components/table/TableCircle';
import type { DrawingBook, Stroke } from '@/lib/client/drawings';
import { useConfirm } from '@/components/ui/Confirm';

const COLORS = ['#efe6d2', '#d4453a', '#60a5fa', '#c9a227'];
const LABELS = ['Parchment', 'Red', 'Blue', 'Gold'];
const B = 'min-h-11 rounded-lg border border-gold/40 bg-ink/85 px-3 disabled:opacity-40 aria-pressed:border-gold aria-pressed:bg-gold/20 aria-pressed:ring-1 aria-pressed:ring-gold';

export function DrawingTable({ book, phase, seats, onChange, guesses, onSeatPress }: {
  book: DrawingBook; phase: string | null; seats: TableSeatView[]; onChange: (day: string, strokes: Stroke[]) => void;
  guesses: ReadonlyMap<number, TableRoleGuess>; onSeatPress: (seat: TableSeatView) => void;
}) {
  const [selected, setSelected] = useState('latest');
  const days = Object.keys(book.days).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const day = selected === 'latest' ? (phase?.startsWith('D') ? phase : days.at(-1)) : selected;
  const entry = day ? book.days[day] : undefined;
  return <>
    <label className="rounded-lg bg-ink/85 pl-3 text-parchment">Day <select aria-label="Drawing day" className={B} value={selected} onChange={e => setSelected(e.target.value)}>
      <option value="latest">{phase?.startsWith('D') ? 'Current day' : 'Latest day'}</option>
      {days.map(d => <option key={d} value={d}>Day {d.slice(1)}</option>)}
    </select></label>
    <Pad key={`${day}-${!!entry?.archived}`} strokes={entry?.strokes ?? []} seats={entry?.archived ? entry.seats : seats}
      editable={!!entry && !entry.archived && day === phase && !!phase?.startsWith('D')}
      label={entry ? `Day ${day!.slice(1)}` : 'Drawing begins on Day 1'} onChange={s => { if (day) onChange(day, s); }}
      guesses={guesses} onSeatPress={onSeatPress} />
  </>;
}

function Pad({ strokes, seats, editable, label, onChange, guesses, onSeatPress }: {
  strokes: Stroke[]; seats: TableSeatView[]; editable: boolean; label: string; onChange: (s: Stroke[]) => void;
  guesses: ReadonlyMap<number, TableRoleGuess>; onSeatPress: (seat: TableSeatView) => void;
}) {
  const [draw, setDraw] = useState(false), [erase, setErase] = useState(false);
  const [color, setColor] = useState(COLORS[0]), [width, setWidth] = useState(1.5);
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [undo, setUndo] = useState<Stroke[][]>([]), [redo, setRedo] = useState<Stroke[][]>([]);
  const gesture = useRef<{ pointer: number; stroke: Stroke } | null>(null);
  const confirm = useConfirm();
  const enabled = editable && draw;
  function commit(next: Stroke[]) { if (editable) { setUndo([...undo, strokes].slice(-30)); setRedo([]); onChange(next); } }
  function point(e: PointerEvent<SVGRectElement>): [number, number] {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.ownerSVGElement!.getScreenCTM()!.inverse());
    return [Math.round(Math.max(0, Math.min(222, p.x)) * 10) / 10, Math.round(Math.max(0, Math.min(380, p.y)) * 10) / 10];
  }
  function down(e: PointerEvent<SVGRectElement>) {
    if (!enabled || gesture.current || !e.isPrimary || e.button !== 0) return;
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    if (erase) {
      const hit = (s: Stroke) => s.points.some((a, i) => {
        const b = s.points[i + 1] ?? a, dx = b[0] - a[0], dy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < 5 + s.width;
      });
      let index = -1;
      strokes.forEach((s, i) => { if (hit(s)) index = i; });
      if (index >= 0) commit(strokes.filter((_, i) => i !== index));
      return;
    }
    const stroke = { color, width, points: [p] };
    gesture.current = { pointer: e.pointerId, stroke }; setDraft(stroke);
  }
  function move(e: PointerEvent<SVGRectElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    const p = point(e), last = g.stroke.points[g.stroke.points.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.5 || g.stroke.points.length >= 10000) return;
    g.stroke = { ...g.stroke, points: [...g.stroke.points, p] }; setDraft(g.stroke);
  }
  function finish(e: PointerEvent<SVGRectElement>, cancel = false) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    gesture.current = null; setDraft(null);
    if (!cancel) commit([...strokes, g.stroke]);
  }
  return <>
    <button className={B} disabled={!editable} aria-pressed={draw} onClick={() => setDraw(!draw)}>Draw</button>
    {enabled && <div className="flex flex-wrap justify-center gap-2" aria-label="Drawing tools">
      {COLORS.map((c, i) => <button key={c} className={B} style={{ color: c }} aria-label={`${LABELS[i]} pen`} aria-pressed={!erase && color === c} onClick={() => { setColor(c); setErase(false); }}>{LABELS[i]}</button>)}
      <button className={B} aria-pressed={width === 3} onClick={() => setWidth(width === 3 ? 1.5 : 3)}>{width === 3 ? 'Thick' : 'Thin'}</button>
      <button className={B} aria-pressed={erase} onClick={() => setErase(!erase)}>Eraser</button>
      <button className={B} disabled={!undo.length} onClick={() => { setRedo([...redo, strokes]); onChange(undo[undo.length - 1]); setUndo(undo.slice(0, -1)); }}>Undo</button>
      <button className={B} disabled={!redo.length} onClick={() => { setUndo([...undo, strokes]); onChange(redo[redo.length - 1]); setRedo(redo.slice(0, -1)); }}>Redo</button>
      <button className={B} disabled={!strokes.length} onClick={async () => { if (await confirm('Clear this day’s drawing?', 'Clear')) commit([]); }}>Clear</button>
    </div>}
    <p className="rounded-full bg-ink/85 px-3 py-1 text-center text-sm text-parchment">
      Only on this phone. {label} · {enabled ? 'Draw on the table.' : 'Tap a seat to guess.'}
    </p>
    <TableCircle seats={seats} shape="tall" pill className="h-[calc(94dvh-22rem)] min-h-80 w-full"
      guesses={guesses} onSeatPress={enabled ? undefined : onSeatPress} drawing={<>
      {[...strokes, ...(draft ? [draft] : [])].map((s, i) => <path data-drawing-stroke key={i} d={s.points.map((p, j) => `${j ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ') + (s.points.length === 1 ? ' l0.01 0' : '')} fill="none" stroke={s.color} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />)}
      <rect data-drawing-surface width="222" height="380" fill="transparent" pointerEvents={enabled ? 'all' : 'none'} style={{ touchAction: enabled ? 'none' : 'auto' }} onPointerDown={down} onPointerMove={move} onPointerUp={e => finish(e)} onPointerCancel={e => finish(e, true)} onLostPointerCapture={e => finish(e, true)} />
    </>} />
  </>;
}
