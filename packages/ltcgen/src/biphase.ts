import type { FrameRate } from './timecode.js';
import type { Waveform } from './options.js';

/** Number of half-bit cells per LTC frame (80 bits x 2 cells). */
export const CELLS_PER_FRAME = 160;

/**
 * Exact incremental sample clock for half-bit cell boundaries.
 * Boundary of cell k is `round(k * sampleRate * den / (160 * num))` (half up),
 * computed with integer arithmetic so long streams never drift.
 */
export class CellClock {
  private readonly num: number;
  private readonly den: number;
  private whole = 0;
  private rem = 0;

  constructor(sampleRate: number, rate: FrameRate) {
    this.num = sampleRate * rate.den;
    this.den = CELLS_PER_FRAME * rate.num;
  }

  /** Sample index of the current cell boundary, rounded to nearest sample. */
  peek(): number {
    return this.whole + (2 * this.rem >= this.den ? 1 : 0);
  }

  /** Advance to the next half-bit cell boundary. */
  advance(): void {
    this.rem += this.num;
    this.whole += Math.floor(this.rem / this.den);
    this.rem %= this.den;
  }
}

/** Mutable state carried from frame to frame to keep the waveform phase-continuous. */
export interface RenderState {
  /** Current waveform level for square/rounded (+1 or -1, before cell-0 transition). */
  level: number;
  /** Sign of the next sine half-cycle segment. */
  sineSign: number;
}

export interface RenderFrameParams {
  /** 80 frame bits (0/1). */
  bits: Uint8Array;
  /** Cell boundary offsets for cells 0..160, relative to the frame start sample. */
  rel: Int32Array;
  /** Samples in this frame (`rel[160]`). */
  frameSamples: number;
  /** Peak amplitude (linear). */
  amplitude: number;
  waveform: Waveform;
  state: RenderState;
  /** Output buffer, length >= frameSamples. */
  out: Float32Array;
}

const sineTables = new Map<number, Float32Array>();

function sineTable(length: number): Float32Array {
  let table = sineTables.get(length);
  if (!table) {
    table = new Float32Array(length + 1);
    for (let i = 0; i <= length; i++) table[i] = Math.sin((Math.PI * i) / length);
    sineTables.set(length, table);
  }
  return table;
}

/**
 * Render one LTC frame as ideal samples (no FIR smoothing, no fades/DC/invert).
 *
 * Biphase-mark encoding: every bit cell has a transition at its start; a bit
 * equal to 1 adds a mid-bit transition. With two half-bit cells per bit, that
 * means transitions at every even cell (0, 2, ... 158) and at odd cell 2b+1
 * when bit b is 1. "rounded" renders the ideal square here and is smoothed
 * later by the stream encoder.
 */
export function renderFrame(params: RenderFrameParams): void {
  const { bits, rel, frameSamples, amplitude, waveform, state, out } = params;

  const transitions: number[] = [];
  for (let cell = 0; cell < CELLS_PER_FRAME; cell++) {
    if (cell % 2 === 0) {
      transitions.push(cell);
    } else if (bits[(cell - 1) >> 1] === 1) {
      transitions.push(cell);
    }
  }
  const count = transitions.length;

  if (waveform === 'sine') {
    for (let j = 0; j < count; j++) {
      const sign = state.sineSign;
      state.sineSign = -state.sineSign;
      const from = rel[transitions[j]!]!;
      const to = j + 1 < count ? rel[transitions[j + 1]!]! : frameSamples;
      const length = to - from;
      const table = sineTable(length);
      for (let i = 0; i < length; i++) {
        out[from + i] = amplitude * sign * table[i]!;
      }
    }
    return;
  }

  // square and rounded share the ideal square wave
  state.level = -state.level;
  for (let j = 0; j < count; j++) {
    if (j > 0) state.level = -state.level;
    const from = rel[transitions[j]!]!;
    const to = j + 1 < count ? rel[transitions[j + 1]!]! : frameSamples;
    out.fill(state.level * amplitude, from, to);
  }
}

/** Normalized Hann window used to round the edges of the square waveform. */
export function hannKernel(length: number): Float32Array {
  if (!Number.isInteger(length) || length < 1) {
    throw new RangeError(`hannKernel length must be a positive integer (got ${length}).`);
  }
  const weights = new Float32Array(length);
  let sum = 0;
  for (let k = 0; k < length; k++) {
    const w = 1 - Math.cos((2 * Math.PI * (k + 1)) / (length + 1));
    weights[k] = w;
    sum += w;
  }
  for (let k = 0; k < length; k++) weights[k] = weights[k]! / sum;
  return weights;
}

/**
 * Apply a causal FIR smoothing kernel frame by frame, carrying history across
 * calls. `history` must have length `kernel.length - 1` and be seedable (the
 * encoder fills it with the first ideal sample so the stream does not fade in).
 */
export function smoothFrame(
  input: Float32Array,
  kernel: Float32Array,
  history: Float32Array,
  out: Float32Array,
): void {
  const length = kernel.length;
  const hist = length - 1;
  const n = input.length;

  const sampleAt = (index: number): number =>
    index < hist ? history[index]! : input[index - hist]!;

  for (let i = 0; i < n; i++) {
    let acc = 0;
    const base = i + hist;
    for (let k = 0; k < length; k++) {
      acc += kernel[k]! * sampleAt(base - k);
    }
    out[i] = acc;
  }

  // Slide the history window forward (in-place safe: reads always target
  // indices ahead of the slot being written).
  const total = hist + n;
  for (let h = 0; h < hist; h++) {
    const index = total - hist + h;
    history[h] = sampleAt(index);
  }
}
