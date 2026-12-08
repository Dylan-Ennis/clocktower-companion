/**
 * The table screen's sounds, worked out as plain numbers (one channel, -1 to 1) so there are no
 * sound files to ship or license. Pure: the same samples every time for a given sample rate.
 */

const TAU = 2 * Math.PI;

/** A bell's tones against its strike note, how strong each is, and how long each rings on. */
const BELL_TONES = [
  { ratio: 0.5, level: 0.45, ring: 1 }, // the hum, an octave below
  { ratio: 1, level: 0.8, ring: 0.75 }, // the strike note
  { ratio: 1.2, level: 0.55, ring: 0.6 }, // the minor third that makes it a bell
  { ratio: 1.5, level: 0.25, ring: 0.45 },
  { ratio: 2, level: 0.7, ring: 0.4 },
  { ratio: 2.5, level: 0.2, ring: 0.28 },
  { ratio: 3, level: 0.25, ring: 0.22 },
  { ratio: 4, level: 0.14, ring: 0.15 },
  { ratio: 5.33, level: 0.07, ring: 0.1 },
];

/** Adds one strike of a bell to `out`, starting `at` seconds in. `ring` is how long the hum lasts. */
function addStrike(out: Float32Array, rate: number, at: number, note: number, ring: number) {
  const start = Math.round(at * rate);
  for (const tone of BELL_TONES) {
    const hz = note * tone.ratio;
    if (hz > rate * 0.45) continue; // too high for this rate to carry
    const fade = ring * tone.ring;
    for (let i = start; i < out.length; i++) {
      const t = (i - start) / rate;
      const struck = Math.min(1, t / 0.004); // a few thousandths of a second to full, so no click
      // Each tone with a faint twin just above it: the slow wobble of a real bell.
      const wave = Math.sin(TAU * hz * t) + 0.35 * Math.sin(TAU * hz * 1.0025 * t);
      out[i] += tone.level * struck * Math.exp(-t / fade) * wave;
    }
  }
}

/** Scales to a fixed loudness and fades the last quarter second to nothing. */
function finish(out: Float32Array, rate: number): Float32Array {
  const tail = Math.min(out.length, Math.round(0.25 * rate));
  for (let k = 0; k < tail; k++) out[out.length - 1 - k] *= 0.5 * (1 - Math.cos((Math.PI * k) / tail));
  let peak = 0;
  for (const x of out) peak = Math.max(peak, Math.abs(x));
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i] *= 0.9 / peak;
  return out;
}

const TOWN_NOTE = 294;
const DUSK_NOTE = 175;

/** One strike of the town bell: played when sounds are turned on, to check the volume. */
export function bellStrike(rate: number): Float32Array {
  const out = new Float32Array(Math.round(3.5 * rate));
  addStrike(out, rate, 0, TOWN_NOTE, 1.5);
  return finish(out, rate);
}

/** The town bell, three strikes: the day timer has run out, come back to the square. */
export function townBell(rate: number): Float32Array {
  const out = new Float32Array(Math.round(6.5 * rate));
  for (const at of [0, 1.5, 3]) addStrike(out, rate, at, TOWN_NOTE, 1.5);
  return finish(out, rate);
}

/** Night falls: one low, slow bell. */
export function nightSound(rate: number): Float32Array {
  const out = new Float32Array(Math.round(4.5 * rate));
  addStrike(out, rate, 0, DUSK_NOTE, 2.4);
  return finish(out, rate);
}
