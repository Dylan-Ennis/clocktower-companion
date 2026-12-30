import { seatPositions, shortName, type SeatFractions } from './layout';
import type { ReactNode } from 'react';
import type { OnlineTable, TableSeat } from '@/server/table';

export type TableSeatView = TableSeat;

/** A seat annotation supplied by the player’s local Table view. */
export type TableRoleGuess = { name: string; iconUrl?: string };

/** What sits in the middle of the table: a small label, a large line and a small line. */
export type TableCentre = { label?: string; main?: string; sub?: string };

/** A phone vote drawn on the seats: who is on trial, whose turn it is, and the votes so far. */
export type TableVoteMarks = { nominee: number; current: number | null; yes: number[]; no: number[]; raised?: number[] };

export function voteMarks(vote: NonNullable<OnlineTable['vote']>): TableVoteMarks {
  return {
    nominee: vote.nomineeSeatNumber, current: vote.currentSeatNumber, raised: vote.raisedSeatNumbers,
    yes: vote.settled.filter(v => v.yes).map(v => v.seatNumber),
    no: vote.settled.filter(v => !v.yes).map(v => v.seatNumber),
  };
}
type Mark = 'nominee' | 'current' | 'yes' | 'no' | 'waiting';
function markOf(v: TableVoteMarks | undefined, seat: number): Mark | undefined {
  if (!v) return undefined;
  if (seat === v.current) return 'current';
  if (v.yes.includes(seat)) return 'yes';
  if (v.no.includes(seat)) return 'no';
  if (seat === v.nominee) return 'nominee';
  return 'waiting';
}

const GOLD = '#c9a227';
const PARCHMENT = '#efe6d2';
const MIST = '#a89f91';
/** A little brighter than the app's blood red, so a dead player's name reads across a room. */
const DEAD_RED = '#d4453a';
const INK = '#0d0a0b';
const BACKING = 'rgb(13 10 11 / 0.85)';

const FRAME = {
  wide: { w: 640, h: 360, cx: 320, cy: 166, rx: 252, ry: 122 },
  tall: { w: 222, h: 380, cx: 111, cy: 176, rx: 78, ry: 138 },
} as const;

/** Seats and names shrink as the table fills, so 15 players still fit. */
function sizing(shape: 'wide' | 'tall', count: number): { r: number; fs: number; maxChars: number } {
  if (shape === 'wide') {
    if (count <= 8) return { r: 23, fs: 19, maxChars: 10 };
    if (count <= 12) return { r: 20, fs: 17, maxChars: 9 };
    return { r: 17, fs: 15, maxChars: 8 };
  }
  if (count <= 6) return { r: 17, fs: 15, maxChars: 9 };
  if (count <= 10) return { r: 15, fs: 13, maxChars: 8 };
  return { r: 12, fs: 11, maxChars: 7 };
}

const ghostOf = (s: TableSeatView) => (s.dead ? (s.ghostVoteUsed ? 'used' : 'ready') : 'none');
const lifeLabel = (s: TableSeatView) => s.dead ? `dead, ghost vote ${ghostOf(s)}` : 'alive';

/**
 * Seats on an oval, seat 1 at the top, clockwise. Each seat keeps its public life and voting marks.
 * The player’s own Table can also supply local role guesses. `pill` backs the names on the day sky.
 */
export function TableCircle({ seats, shape, pill, centre, votes, className, drawing, guesses, onSeatPress, seatFractions, viewBox, drawingActive }: {
  seats: TableSeatView[]; shape: 'wide' | 'tall'; pill: boolean; centre?: TableCentre; votes?: TableVoteMarks; className?: string;
  drawing?: ReactNode;
  seatFractions?: SeatFractions;
  viewBox?: string;
  drawingActive?: boolean;
  guesses?: ReadonlyMap<number, TableRoleGuess>;
  onSeatPress?: (seat: TableSeatView) => void;
}) {
  const f = FRAME[shape];
  const base = sizing(shape, seats.length);
  const at = seatPositions(seats.length, f.rx / f.ry, seatFractions ? seats.map(s => seatFractions[s.seatNumber]) : undefined);
  // In a newly occupied gap keep both existing centers fixed and compact the seats if needed.
  let minDistance = Infinity;
  if (seatFractions) for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) {
    minDistance = Math.min(minDistance, Math.hypot((at[i].x - at[j].x) * f.rx, (at[i].y - at[j].y) * f.ry));
  }
  const r = Math.max(5, Math.min(base.r, Math.floor((minDistance - 3) / 2)));
  const fs = Math.max(8, Math.min(base.fs, r));
  const { maxChars } = base;
  const big = shape === 'wide' ? 58 : 30;
  // Digits and a room code get the large size; a phrase ("Time's up", "Good wins") a smaller one.
  const mainSize = centre?.main && centre.main.length > 5 ? Math.round(big * 0.6) : big;
  // Alone in the middle (no timer running), the label is the thing to read, so it grows.
  const labelSize = (shape === 'wide' ? 16 : 11) * (centre?.main ? 1 : 1.5);
  const subSize = shape === 'wide' ? 14 : 10;
  const labelWidth = (centre?.label?.length ?? 0) * labelSize * 1.05 + labelSize * 2;
  const back = centre?.main
    ? { w: Math.max(big * 3.5, labelWidth), h: big * 1.75, y: f.cy - big * 0.9 }
    : { w: labelWidth, h: labelSize * 2.4, y: f.cy - labelSize * 1.2 };

  return (
    // The box around the table: the app's card look (thin gold border, dark glass), kept light
    // enough for the sky to show through.
    <div data-table-frame className={`rounded-3xl border-2 border-gold/50 bg-ink/35 p-1 flex min-h-0 flex-col shadow-[0_10px_40px_-12px_rgb(0_0_0/0.8)] ${className ?? ''}`}>
      <svg viewBox={viewBox ?? `0 0 ${f.w} ${f.h}`} data-table-svg className="h-full min-h-0 w-full flex-1" style={{ touchAction: drawingActive ? 'none' : undefined }} aria-hidden={!onSeatPress}>
        {centre && (
          <g>
            {pill && (centre.main || centre.label) && (
              <rect x={f.cx - back.w / 2} y={back.y} width={back.w} height={back.h} rx={Math.min(back.h / 2, big * 0.85)} fill={BACKING} />
            )}
            {centre.label && (
              <text x={f.cx} y={centre.main ? f.cy - big * 0.38 : f.cy + labelSize * 0.35} textAnchor="middle" fill={GOLD}
                style={{ fontFamily: 'var(--font-display)', fontSize: labelSize, letterSpacing: '0.2em', textTransform: 'uppercase' }}>
                {centre.label}
              </text>
            )}
            {centre.main && (
              <text x={f.cx} y={f.cy + mainSize * 0.55} textAnchor="middle" fill={PARCHMENT}
                style={{ fontFamily: 'var(--font-body)', fontWeight: 700, fontSize: mainSize, fontVariantNumeric: 'lining-nums tabular-nums' }}>
                {centre.main}
              </text>
            )}
            {centre.sub && (
              <text x={f.cx} y={f.cy + big * 1.2} textAnchor="middle" fill={PARCHMENT}
                style={{ fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: subSize }}>
                {centre.sub}
              </text>
            )}
          </g>
        )}

        {seats.map((s, i) => {
          const x = Math.round(f.cx + f.rx * at[i].x);
          const y = Math.round(f.cy + f.ry * at[i].y);
          const ghost = ghostOf(s);
          const name = shortName(s.name, maxChars);
          const textWidth = [...name].length * fs * 0.5 + (ghost === 'ready' ? fs * 0.9 : 0);
          const nameY = y + r + fs + 3;
          // A long name beside the edge slides inwards rather than being cut off.
          const half = textWidth / 2 + 8;
          const nx = Math.min(f.w - half - 2, Math.max(half + 2, x));
          const hw = r * 0.85;
          const mark = markOf(votes, s.seatNumber);
          const raised = votes?.raised?.includes(s.seatNumber);
          const guess = guesses?.get(s.seatNumber);
          const hitRadius = seatFractions ? Math.min(Math.max(19, r + 5), Math.max(5, minDistance / 2)) : Math.max(19, r + 5);
          const badgeX = x + r * 0.72;
          const badgeY = y + r * 0.72;
          const seatColor = s.travellerRole ? '#c4b5fd' : GOLD;
          return (
            <g key={s.seatNumber} data-seat={s.seatNumber} data-seat-x={x} data-seat-y={y} data-dead={s.dead ? 'true' : 'false'} data-ghost={ghost} data-vote={mark}
              data-hand={raised ? 'raised' : undefined}
              opacity={mark === 'no' ? 0.55 : 1}
              role={onSeatPress ? 'button' : undefined}
              tabIndex={onSeatPress ? 0 : undefined}
              className={onSeatPress ? 'group/seat cursor-pointer focus:outline-none' : undefined}
              aria-label={onSeatPress ? `Guess role for ${s.name}, seat ${s.seatNumber}, ${lifeLabel(s)}${s.travellerRole ? `, Traveller: ${s.travellerRole}` : ''}${guess ? `, your guess: ${guess.name}` : ''}` : undefined}
              onClick={onSeatPress ? () => onSeatPress(s) : undefined}
              onKeyDown={onSeatPress ? event => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSeatPress(s);
                }
              } : undefined}>
              {onSeatPress && (
                <>
                  <rect x={x - hitRadius} y={y - hitRadius} width={hitRadius * 2} height={hitRadius * 2} fill="transparent" />
                  <circle cx={x} cy={y} r={r + 4} fill="none" stroke={PARCHMENT} strokeWidth={2}
                    className="pointer-events-none opacity-0 group-focus-visible/seat:opacity-100" />
                </>
              )}
              {/* Whose turn: a glowing gold halo. On trial: a red ring. */}
              {mark === 'current' && (
                <circle cx={x} cy={y} r={r + 7} fill="none" stroke={GOLD} strokeWidth={4} className="motion-safe:animate-pulse"
                  style={{ filter: `drop-shadow(0 0 6px ${GOLD})` }} />
              )}
              {(mark === 'nominee' || (votes && s.seatNumber === votes.nominee && mark !== 'current')) && (
                <circle cx={x} cy={y} r={r + 6} fill="none" stroke={DEAD_RED} strokeWidth={3.5} />
              )}
              {s.dead ? (
                <>
                  <path d={`M${x - hw},${y + r} V${y - r * 0.2} A${hw},${hw} 0 0 1 ${x + hw},${y - r * 0.2} V${y + r} Z`}
                    fill="#241b28" stroke={MIST} strokeWidth={1.5} />
                  {!guess && <text x={x} y={y + r * 0.5} textAnchor="middle" fill={MIST} style={{ fontSize: r }}>†</text>}
                </>
              ) : (
                <>
                  <circle cx={x} cy={y} r={r} fill={mark === 'yes' ? GOLD : BACKING} stroke={mark === 'no' ? MIST : seatColor} strokeWidth={2.5} />
                  {/* The body font: the display font's 1 reads as a capital I across a room. */}
                  {!guess && (
                    <text x={x} y={y + r * 0.36} textAnchor="middle" fill={mark === 'yes' ? INK : mark === 'no' ? MIST : seatColor}
                      style={{ fontFamily: 'var(--font-body)', fontWeight: 700, fontSize: r * 1.1, fontVariantNumeric: 'lining-nums' }}>
                      {s.seatNumber}
                    </text>
                  )}
                </>
              )}
              {guess && (
                <g pointerEvents="none">
                  <title>{`Your guess: ${guess.name}`}</title>
                  {guess.iconUrl ? (
                    <image href={guess.iconUrl} x={x - r * 0.94} y={y - r * 0.98} width={r * 1.88} height={r * 1.88} />
                  ) : (
                    <text x={x} y={y + r * 0.2} textAnchor="middle" fill={PARCHMENT} style={{ fontSize: r * 0.66 }}>
                      {shortName(guess.name, 4)}
                    </text>
                  )}
                  <circle cx={badgeX} cy={badgeY} r={r * 0.46} fill={INK} stroke={s.dead ? MIST : GOLD} strokeWidth={1.2} />
                  <text x={badgeX} y={badgeY + r * 0.21} textAnchor="middle" fill={PARCHMENT}
                    style={{ fontFamily: 'var(--font-body)', fontWeight: 700, fontSize: r * 0.71, fontVariantNumeric: 'lining-nums' }}>
                    {s.seatNumber}
                  </text>
                </g>
              )}
              {pill && <rect x={nx - half} y={nameY - fs + 1} width={textWidth + 16} height={fs + 5} rx={(fs + 5) / 2} fill={BACKING} />}
              <text x={nx - (ghost === 'ready' ? fs * 0.45 : 0)} y={nameY} textAnchor="middle" fill={s.dead ? DEAD_RED : PARCHMENT}
                style={{ fontFamily: 'var(--font-body)', fontWeight: 700, fontSize: fs }}>
                {name}
              </text>
              {mark === 'yes' && s.dead && (
                <circle cx={x} cy={y - r * 0.9} r={r * 0.35} fill={GOLD} />
              )}
              {raised && (
                <g transform={`translate(${x + r * 0.95},${y - r * 0.95})`}>
                  <circle r={r * 0.74} fill={INK} stroke={GOLD} strokeWidth={1.5} />
                  <text y={r * 0.37} textAnchor="middle" fill={PARCHMENT} style={{ fontSize: r }}>✋</text>
                </g>
              )}
              {ghost === 'ready' && (
                <g transform={`translate(${nx + textWidth / 2 - fs * 0.35},${nameY - fs * 0.32}) scale(${fs / 16})`}>
                  <path d="M-6,7 V-1 A6,6 0 0 1 6,-1 V7 L3,5 L0,7 L-3,5 Z" fill={PARCHMENT} />
                  <circle cx={-2.2} cy={-1} r={1.1} fill="#0d0a0b" />
                  <circle cx={2.2} cy={-1} r={1.1} fill="#0d0a0b" />
                </g>
              )}
            </g>
          );
        })}
        {drawing}
      </svg>

      {/* During a vote the circle has a fixed height. Keep the ability list on the regular table. */}
      {!votes && seats.some(s => s.travellerRole) && (
        <ul aria-label="Travellers at the table" className="max-h-28 shrink-0 overflow-y-auto flex flex-wrap justify-center gap-2 text-sm">
          {seats.filter(s => s.travellerRole).map(s => (
            <li key={s.seatNumber} className="max-w-full rounded-lg border border-violet-300/30 bg-ink/75 px-3 py-1 [overflow-wrap:anywhere]">
              <span className="text-violet-300">{s.name} · {s.travellerRole}</span>
              {s.travellerAbility && <p className="text-mist">{s.travellerAbility}</p>}
            </li>
          ))}
        </ul>
      )}

      {/* The same facts in words, for anyone who can't see the picture. */}
      <ul className="sr-only" aria-hidden={onSeatPress ? true : undefined}>
        {seats.map(s => {
          const guess = guesses?.get(s.seatNumber);
          return (
            <li key={s.seatNumber}>
              Seat {s.seatNumber}, {s.name}, {lifeLabel(s)}
              {guess && `, your guess: ${guess.name}`}
              {votes && ({ nominee: ', nominated', current: ', voting now', yes: ', voted yes', no: ', voted no', waiting: '' } as const)[markOf(votes, s.seatNumber)!]}
              {votes?.raised?.includes(s.seatNumber) && ', hand raised'}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
