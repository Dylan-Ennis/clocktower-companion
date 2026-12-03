'use client';

import { useState } from 'react';
import { nextSky, starField, type SkyKind } from './skyState';

const STARS = starField(16, 7);

/**
 * The night or day sky behind a player page. On a change of phase the colours blend from one sky
 * into the other while the old sky's things (stars, moon / sun, clouds) drift up and out and the new
 * ones rise in, always upward. `kind` null means "not known yet": night shows, and the first known
 * phase then appears at once.
 */
export function Sky({ kind }: { kind: SkyKind | null }) {
  const [state, setState] = useState(() => nextSky(null, kind));
  const next = nextSky(state.shown, kind);
  if (next.shown !== state.shown) setState(next);

  const shown = state.shown ?? 'night';
  const layer = (k: SkyKind) =>
    k === shown ? (state.animate ? 'sky-in' : 'sky-on') : state.animate ? 'sky-out' : 'sky-off';

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className={`sky-layer sky-night ${layer('night')}`}>
        <div className="sky-things">
          <div className="sky-moon" />
          {STARS.map((s, i) => (
            <span key={i} className="sky-star"
              style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.size, height: s.size, opacity: s.opacity, animationDelay: `${s.delay}s` }} />
          ))}
        </div>
      </div>
      <div className={`sky-layer sky-day ${layer('day')}`}>
        <div className="sky-things">
          <div className="sky-sun" />
          <div className="sky-cloud" style={{ left: '6%', top: '33%', width: '60%' }} />
          <div className="sky-cloud" style={{ left: '40%', top: '37%', width: '52%', opacity: 0.75 }} />
        </div>
      </div>
    </div>
  );
}
