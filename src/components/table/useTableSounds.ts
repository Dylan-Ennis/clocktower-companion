'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { startSounds, type SoundPlayer } from '@/lib/client/tableSounds';
import { cueFor, type Heard } from '@/lib/sound/cues';

/**
 * The table screen's sounds: the night sound when night falls and the town bell when the day timer
 * runs out. Off until someone presses the switch on that screen (a browser allows sound only after
 * a press), and off again on every fresh load. `now` is what the table shows, or null before it
 * has an answer. Phones never use this.
 */
export function useTableSounds(now: Heard | null): { on: boolean; failed: boolean; toggle: () => void } {
  const [on, setOn] = useState(false);
  const [failed, setFailed] = useState(false);
  const player = useRef<SoundPlayer | null>(null);
  const before = useRef<Heard | null>(null);

  const known = now !== null;
  const status = now?.status ?? '';
  const phase = now?.phase ?? null;
  const timeUp = now?.timeUp ?? null;
  useEffect(() => {
    if (!known) return;
    const seen = { status, phase, timeUp };
    const cue = cueFor(before.current, seen);
    before.current = seen;
    if (cue) player.current?.play(cue);
  }, [known, status, phase, timeUp]);

  // Leaving the page cuts off a sound still playing.
  useEffect(() => () => player.current?.stop(), []);

  const toggle = useCallback(async () => {
    if (player.current) {
      player.current.close();
      player.current = null;
      setOn(false);
      return;
    }
    const started = await startSounds();
    if (!started) { setFailed(true); return; }
    if (player.current) { started.close(); return; } // pressed twice before the first press finished
    player.current = started;
    started.play('check');
    setOn(true);
  }, []);

  return { on, failed, toggle };
}
