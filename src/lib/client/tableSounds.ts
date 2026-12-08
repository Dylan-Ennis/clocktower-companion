'use client';

import type { Cue } from '@/lib/sound/cues';
import { bellStrike, nightSound, townBell } from '@/lib/sound/sounds';

/** A cue, or 'check': one strike of the bell when the sounds are turned on, to set the volume by. */
export type TableSound = Cue | 'check';
const MAKE: Record<TableSound, (rate: number) => Float32Array> = { night: nightSound, timeUp: townBell, check: bellStrike };

export interface SoundPlayer {
  play(sound: TableSound): void;
  /** Cuts off whatever is playing. */
  stop(): void;
  /** Stops for good and lets go of the sound output. */
  close(): void;
}

/**
 * Opens the browser's sound output for the table screen. Call it from a press: a browser lets a
 * page make sound only after someone has clicked or tapped it. Null when this browser can't.
 */
export async function startSounds(): Promise<SoundPlayer | null> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    const ctx = new Ctx();
    await ctx.resume();
    const made = new Map<TableSound, AudioBuffer>();
    const bufferFor = (sound: TableSound) => {
      let buffer = made.get(sound);
      if (!buffer) {
        const samples = MAKE[sound](ctx.sampleRate);
        buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
        buffer.getChannelData(0).set(samples);
        made.set(sound, buffer);
      }
      return buffer;
    };
    let playing: AudioBufferSourceNode | null = null;
    const stop = () => {
      try { playing?.stop(); } catch { /* it had already finished */ }
      playing = null;
    };
    // Working a sound out takes a moment: do the others ahead of time, so a cue plays at once.
    const ahead = window.setTimeout(() => { try { bufferFor('night'); bufferFor('timeUp'); } catch { /* made when first played */ } }, 500);
    return {
      play(sound) {
        try {
          stop();
          void ctx.resume(); // a screen that slept may have paused its sound
          const source = ctx.createBufferSource();
          source.buffer = bufferFor(sound);
          source.connect(ctx.destination);
          source.start();
          playing = source;
        } catch { /* a sound that can't play is never worth breaking the table for */ }
      },
      stop,
      close() {
        window.clearTimeout(ahead);
        stop();
        void ctx.close().catch(() => {});
      },
    };
  } catch {
    return null;
  }
}
